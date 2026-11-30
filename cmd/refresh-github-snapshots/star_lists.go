package main

import (
 "bytes"
 "context"
 "encoding/json"
 "errors"
 "fmt"
 "io"
 "net/http"
 "os"
 "sort"
 "strings"
)

// The persisted snapshot contains only confirmed public list names/IDs and
// membership of repositories in the independently validated public stars set.
type starList struct {
 ID string `json:"id"`
 Name string `json:"name"`
 Slug string `json:"slug"`
 RepositoryIDs []string `json:"repository_ids"`
}
type starListSnapshot struct {
 Available bool `json:"available"`
 Lists []starList `json:"lists"`
}
type listPageInfo struct {
 HasNextPage *bool
 EndCursor *string
}
type listHeader struct {
 ID, Name, Slug string
 IsPrivate *bool
}
type listItem struct {
 Type string `json:"__typename"`
 ID, NameWithOwner string
 IsPrivate *bool
}
const listHeadersQuery = `query($after:String) {
 user(login:"arran4") { login lists(first:100,after:$after) {
 nodes { id name slug isPrivate } pageInfo { hasNextPage endCursor }
 } }
}`
const listItemsQuery = `query($id:ID!,$after:String) {
 node(id:$id) { ... on UserList { id name slug isPrivate items(first:100,after:$after) {
 nodes { __typename ... on Repository { id nameWithOwner isPrivate } }
 pageInfo { hasNextPage endCursor }
 } } }
}`

// Do not echo GraphQL payloads/errors: even an error can contain private names.
func (c client) listQuery(ctx context.Context, query string, variables map[string]any, out any) error {
 payload,err:=json.Marshal(map[string]any{"query":query,"variables":variables});if err!=nil{return err}
 req,err:=http.NewRequestWithContext(ctx,http.MethodPost,strings.TrimRight(c.baseURL,"/")+"/graphql",bytes.NewReader(payload))
 if err!=nil{return err}
 req.Header.Set("Authorization","Bearer "+c.token)
 req.Header.Set("Content-Type","application/json")
 req.Header.Set("Accept","application/json")
 req.Header.Set("User-Agent","arran4-github-pages-snapshot")
 resp,err:=c.http.Do(req);if err!=nil{return err};defer resp.Body.Close()
 if resp.StatusCode!=http.StatusOK{return fmt.Errorf("Stars lists GraphQL HTTP %d",resp.StatusCode)}
 var envelope struct {Data json.RawMessage; Errors []json.RawMessage}
 if err:=json.NewDecoder(io.LimitReader(resp.Body,4<<20)).Decode(&envelope);err!=nil{return errors.New("invalid Stars lists GraphQL response")}
 if len(envelope.Errors)>0||len(envelope.Data)==0||string(envelope.Data)=="null"{return errors.New("Stars lists GraphQL unavailable or incomplete")}
 if err:=json.Unmarshal(envelope.Data,out);err!=nil{return errors.New("invalid Stars lists response data")}
 return nil
}

func nextListCursor(info listPageInfo, seen map[string]bool)(*string,error){
 if info.HasNextPage==nil{return nil,errors.New("missing Stars list pagination status")}
 if !*info.HasNextPage{return nil,nil}
 if info.EndCursor==nil||*info.EndCursor==""||seen[*info.EndCursor]{return nil,errors.New("invalid or repeated Stars list cursor")}
 seen[*info.EndCursor]=true
 return info.EndCursor,nil
}

func (c client) collectListHeaders(ctx context.Context)([]listHeader,error){
 var after *string
 cursors:=map[string]bool{}
 ids:=map[string]bool{}
 headers:=[]listHeader{}
 for page:=0;page<c.maxPages;page++{
  if err:=ctx.Err();err!=nil{return nil,err}
  var response struct { User *struct {Login string; Lists *struct{Nodes []*listHeader; PageInfo listPageInfo}} }
  if err:=c.listQuery(ctx,listHeadersQuery,map[string]any{"after":after},&response);err!=nil{return nil,err}
  if response.User==nil||response.User.Login!="arran4"||response.User.Lists==nil||response.User.Lists.Nodes==nil{return nil,errors.New("missing public user lists")}
  for _,h:=range response.User.Lists.Nodes{
   if h==nil||h.IsPrivate==nil||h.ID==""||ids[h.ID]{return nil,errors.New("invalid or duplicate list identity")}
   ids[h.ID]=true
   if *h.IsPrivate{continue} // Never request private list membership.
   if strings.TrimSpace(h.Name)==""||h.Slug==""{return nil,errors.New("invalid public list metadata")}
   headers=append(headers,*h)
  }
  next,err:=nextListCursor(response.User.Lists.PageInfo,cursors);if err!=nil{return nil,err};if next==nil{return headers,nil}
  after=next;c.sleep(c.pause)
 }
 return nil,errors.New("Stars list pagination limit exceeded")
}

func (c client) collectListMembers(ctx context.Context,h listHeader,public map[string]string)(starList,error){
 result:=starList{ID:h.ID,Name:h.Name,Slug:h.Slug,RepositoryIDs:[]string{}}
 var after *string
 cursors:=map[string]bool{}
 ids:=map[string]bool{}
 for page:=0;page<c.maxPages;page++{
  if err:=ctx.Err();err!=nil{return starList{},err}
  var response struct { Node *struct{listHeader; Items *struct{Nodes []*listItem; PageInfo listPageInfo}} }
  if err:=c.listQuery(ctx,listItemsQuery,map[string]any{"id":h.ID,"after":after},&response);err!=nil{return starList{},err}
  node:=response.Node
  // Recheck visibility on every page. A changed list must not be published.
  if node==nil||node.ID!=h.ID||node.IsPrivate==nil||*node.IsPrivate||node.Name!=h.Name||node.Slug!=h.Slug||node.Items==nil||node.Items.Nodes==nil{return starList{},errors.New("public list changed or membership unavailable")}
  for _,item:=range node.Items.Nodes{
   if item==nil{return starList{},errors.New("missing list member")}
   if item.Type!="Repository"{continue}
   if item.IsPrivate==nil||item.ID==""||item.NameWithOwner==""{return starList{},errors.New("invalid repository list member")}
   if *item.IsPrivate{continue}
   if name,ok:=public[item.ID];ok&&name==item.NameWithOwner&&!ids[item.ID]{
    ids[item.ID]=true;result.RepositoryIDs=append(result.RepositoryIDs,item.ID)
   }
  }
  next,err:=nextListCursor(node.Items.PageInfo,cursors);if err!=nil{return starList{},err}
  if next==nil{sort.Strings(result.RepositoryIDs);return result,nil}
  after=next;c.sleep(c.pause)
 }
 return starList{},errors.New("Stars membership pagination limit exceeded")
}

func (c client) collectStarLists(ctx context.Context,starred []repository)(starListSnapshot,error){
 empty:=starListSnapshot{Lists:[]starList{}}
 if c.token==""{return empty,errors.New("no GraphQL credential")}
 public:=make(map[string]string,len(starred))
 for _,r:=range starred{if !r.Private{public[r.NodeID]=r.FullName}}
 headers,err:=c.collectListHeaders(ctx);if err!=nil{return empty,err}
 result:=starListSnapshot{Available:true,Lists:[]starList{}}
 for _,h:=range headers{
  c.sleep(c.pause)
  list,err:=c.collectListMembers(ctx,h,public);if err!=nil{return empty,err}
  result.Lists=append(result.Lists,list)
 }
 // Recheck the entire public header set so a list becoming private, disappearing
 // or being renamed during collection cannot leave an inconsistent snapshot.
 if len(headers)>0{
  c.sleep(c.pause)
  final,err:=c.collectListHeaders(ctx);if err!=nil{return empty,err}
  same:=map[string]listHeader{}
  for _,h:=range final{same[h.ID]=h}
  if len(same)!=len(headers){return empty,errors.New("public list set changed during refresh")}
  for _,h:=range headers{if n,ok:=same[h.ID];!ok||n.Name!=h.Name||n.Slug!=h.Slug{return empty,errors.New("public list metadata changed during refresh")}}
 }
 sort.Slice(result.Lists,func(i,j int)bool{return result.Lists[i].ID<result.Lists[j].ID})
 return result,nil
}

func refreshStarLists(ctx context.Context,c client,starred []repository)starListSnapshot{
 result,err:=c.collectStarLists(ctx,starred)
 if err!=nil{
  // A stale public list may since have become private. Fail closed instead of
  // republishing unverified membership. The main repo/star snapshots still run.
  fmt.Fprintln(os.Stderr,"::warning::Public Stars lists unavailable; omitting unverified list membership")
  return starListSnapshot{Lists:[]starList{}}
 }
 fmt.Printf("Verified %d public Stars lists\n",len(result.Lists))
 return result
}
