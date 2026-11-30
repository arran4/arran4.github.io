package main

import (
 "bytes"
 "context"
 "encoding/json"
 "fmt"
 "io"
 "net/http"
 "os"
 "path/filepath"
 "strings"
 "time"
)

type releaseMetadata struct {
 Tag string `json:"tag"`
 Published string `json:"published"`
 URL string `json:"url"`
}

type releaseNode struct {
 ID string
 NameWithOwner string
 IsPrivate bool
 LatestRelease *struct {
  TagName string
  PublishedAt string
  URL string
  IsDraft bool
  IsPrerelease bool
 }
}

// Only query IDs from the already validated public owned repository list.
func (c client) releaseBatch(ctx context.Context, repos []repository) ([]releaseNode,error) {
 ids:=make([]string,len(repos))
 for i,r:=range repos { ids[i]=r.NodeID }
 query:="query($ids:[ID!]!) { nodes(ids:$ids) { ... on Repository { id nameWithOwner isPrivate latestRelease { tagName publishedAt url isDraft isPrerelease } } } }"
 payload,err:=json.Marshal(map[string]any{"query":query,"variables":map[string]any{"ids":ids}})
 if err!=nil{return nil,err}
 req,err:=http.NewRequestWithContext(ctx,http.MethodPost,strings.TrimRight(c.baseURL,"/")+"/graphql",bytes.NewReader(payload))
 if err!=nil{return nil,err}
 req.Header.Set("Authorization","Bearer "+c.token)
 req.Header.Set("Content-Type","application/json")
 req.Header.Set("Accept","application/json")
 resp,err:=c.http.Do(req);if err!=nil{return nil,err};defer resp.Body.Close()
 if resp.StatusCode!=http.StatusOK{return nil,fmt.Errorf("release GraphQL HTTP %d",resp.StatusCode)}
 var result struct { Data struct { Nodes []*releaseNode }; Errors []json.RawMessage }
 if err:=json.NewDecoder(io.LimitReader(resp.Body,2<<20)).Decode(&result);err!=nil{return nil,err}
 if len(result.Errors)>0||len(result.Data.Nodes)!=len(repos){return nil,fmt.Errorf("incomplete release GraphQL batch")}
 out:=make([]releaseNode,len(repos))
 for i,node:=range result.Data.Nodes {
  if node==nil||node.ID!=repos[i].NodeID||node.NameWithOwner!=repos[i].FullName||node.IsPrivate{return nil,fmt.Errorf("invalid or non-public release repository")}
  if rel:=node.LatestRelease;rel!=nil {
   if rel.IsDraft||rel.IsPrerelease||rel.TagName==""||!strings.HasPrefix(rel.URL,"https://github.com/"+node.NameWithOwner+"/releases/tag/"){return nil,fmt.Errorf("invalid public stable release")}
   if _,err:=time.Parse(time.RFC3339,rel.PublishedAt);err!=nil{return nil,err}
  }
  out[i]=*node
 }
 return out,nil
}

func enrichReleases(ctx context.Context,c client,directory string,repos []repository) {
 // Preserve previous verified release values if the optional endpoint is unavailable.
 var prior []repository
 if raw,err:=os.ReadFile(filepath.Join(directory,"github","repositories.json"));err==nil { _=json.Unmarshal(raw,&prior) }
 byID:=make(map[string]repository,len(prior))
 for _,r:=range prior { if !r.Private { byID[r.NodeID]=r } }
 for i:=range repos {
  if old,ok:=byID[repos[i].NodeID];ok&&old.FullName==repos[i].FullName {
   repos[i].LatestRelease=old.LatestRelease
   repos[i].ReleaseChecked=old.ReleaseChecked
  }
 }
 if c.token=="" { return }
 const batchSize=40
 for start:=0;start<len(repos);start+=batchSize {
  if ctx.Err()!=nil {return}
  end:=start+batchSize;if end>len(repos){end=len(repos)}
  nodes,err:=c.releaseBatch(ctx,repos[start:end])
  if err!=nil {
   fmt.Fprintf(os.Stderr,"::warning::Public release enrichment unavailable; retaining last verified values: %v\n",err)
   return
  }
  for i,node:=range nodes {
   r:=&repos[start+i];r.ReleaseChecked=true;r.LatestRelease=nil
   if rel:=node.LatestRelease;rel!=nil {r.LatestRelease=&releaseMetadata{Tag:rel.TagName,Published:rel.PublishedAt,URL:rel.URL}}
  }
  if end<len(repos){c.sleep(c.pause)}
 }
}
