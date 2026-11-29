package main

import (
 "context"
 "encoding/json"
 "fmt"
 "net/http"
 "reflect"
 "strings"
 "testing"
)

func TestPublicStarListsPaginationAndPrivacy(t *testing.T){
 a,b:=sample("a"),sample("b")
 private:=sample("private");private.Private=true
 other:=sample("not-starred")
 headerCalls:=0
 memberCalls:=map[string]int{}
 s:=serveJSON(t,func(w http.ResponseWriter,r *http.Request){
  if r.URL.Path!="/graphql"||r.Header.Get("Authorization")!="Bearer test"{t.Error("unexpected request")}
  var req struct{Query string;Variables map[string]any}
  if err:=json.NewDecoder(r.Body).Decode(&req);err!=nil{t.Error(err);w.WriteHeader(400);return}
  if strings.Contains(req.Query,"user(login:"){
   headerCalls++
   if req.Variables["after"]==nil{
    fmt.Fprint(w,`{"data":{"user":{"login":"arran4","lists":{"nodes":[{"id":"L_1","name":"Renamed list","slug":"renamed","isPrivate":false},{"id":"L_private","name":"PRIVATE","slug":"private","isPrivate":true}],"pageInfo":{"hasNextPage":true,"endCursor":"next"}}}}}`)
   }else if req.Variables["after"]=="next"{
    fmt.Fprint(w,`{"data":{"user":{"login":"arran4","lists":{"nodes":[{"id":"L_2","name":"Other","slug":"other","isPrivate":false}],"pageInfo":{"hasNextPage":false,"endCursor":null}}}}}`)
   }else{t.Error("unexpected header cursor");w.WriteHeader(400)}
   return
  }
  id,_:=req.Variables["id"].(string)
  memberCalls[id]++
  switch id{
  case "L_1":
   if req.Variables["after"]==nil{
    fmt.Fprint(w,`{"data":{"node":{"id":"L_1","name":"Renamed list","slug":"renamed","isPrivate":false,"items":{"nodes":[{"__typename":"Repository","id":"R_test_a","nameWithOwner":"arran4/a","isPrivate":false},{"__typename":"Repository","id":"R_test_private","nameWithOwner":"arran4/private","isPrivate":true},{"__typename":"Repository","id":"R_test_not-starred","nameWithOwner":"arran4/not-starred","isPrivate":false},{"__typename":"Gist"}],"pageInfo":{"hasNextPage":true,"endCursor":"more"}}}}}`)
   }else if req.Variables["after"]=="more"{
    fmt.Fprint(w,`{"data":{"node":{"id":"L_1","name":"Renamed list","slug":"renamed","isPrivate":false,"items":{"nodes":[{"__typename":"Repository","id":"R_test_b","nameWithOwner":"arran4/b","isPrivate":false},{"__typename":"Repository","id":"R_test_a","nameWithOwner":"arran4/a","isPrivate":false}],"pageInfo":{"hasNextPage":false}}}}}`)
   }else{t.Error("unexpected member cursor");w.WriteHeader(400)}
  case "L_2":
   fmt.Fprint(w,`{"data":{"node":{"id":"L_2","name":"Other","slug":"other","isPrivate":false,"items":{"nodes":[{"__typename":"Repository","id":"R_test_a","nameWithOwner":"arran4/a","isPrivate":false}],"pageInfo":{"hasNextPage":false}}}}}`)
  default:t.Errorf("unexpected member request: %s",id);w.WriteHeader(400)
  }
 });defer s.Close()
 c:=newClient(s);c.token="test"
 got,err:=c.collectStarLists(context.Background(),[]repository{a,b,private})
 if err!=nil{t.Fatal(err)}
 if !got.Available||len(got.Lists)!=2||headerCalls!=4||memberCalls["L_1"]!=2||memberCalls["L_2"]!=1||memberCalls["L_private"]!=0{t.Fatalf("invalid pagination: %+v, %d, %v",got,headerCalls,memberCalls)}
 if got.Lists[0].Name!="Renamed list"||!reflect.DeepEqual(got.Lists[0].RepositoryIDs,[]string{a.NodeID,b.NodeID})||!reflect.DeepEqual(got.Lists[1].RepositoryIDs,[]string{a.NodeID}){t.Fatalf("unexpected public memberships: %+v",got)}
 raw,_:=json.Marshal(got)
 for _,secret:=range []string{private.NodeID,other.NodeID,"L_private","PRIVATE"}{if strings.Contains(string(raw),secret){t.Fatal("non-public or non-starred record persisted")}}
}

func TestStarListsFailClosedOnPartialOrChangedResponse(t *testing.T){
 for _,tc:=range []string{"partial","private","cursor","permission","visibility-missing","rename"}{
  t.Run(tc,func(t *testing.T){
   headers:=0
   s:=serveJSON(t,func(w http.ResponseWriter,r *http.Request){
    var req struct{Query string}
    json.NewDecoder(r.Body).Decode(&req)
    if strings.Contains(req.Query,"user(login:"){
     headers++
     if tc=="permission"{w.WriteHeader(403);return}
     if tc=="rename"&&headers>1{
      fmt.Fprint(w,`{"data":{"user":{"login":"arran4","lists":{"nodes":[{"id":"L","name":"New name","slug":"new","isPrivate":false}],"pageInfo":{"hasNextPage":false}}}}}`)
      return
     }
     fmt.Fprint(w,`{"data":{"user":{"login":"arran4","lists":{"nodes":[{"id":"L","name":"Public","slug":"public","isPrivate":false}],"pageInfo":{"hasNextPage":false}}}}}`)
     return
    }
    switch tc{
    case "partial":fmt.Fprint(w,`{"data":{"node":null},"errors":[{"message":"private name must not be logged"}]}`)
    case "private":fmt.Fprint(w,`{"data":{"node":{"id":"L","name":"Public","slug":"public","isPrivate":true,"items":{"nodes":[],"pageInfo":{"hasNextPage":false}}}}}`)
    case "cursor":fmt.Fprint(w,`{"data":{"node":{"id":"L","name":"Public","slug":"public","isPrivate":false,"items":{"nodes":[],"pageInfo":{"hasNextPage":true,"endCursor":"same"}}}}}`)
    case "visibility-missing":fmt.Fprint(w,`{"data":{"node":{"id":"L","name":"Public","slug":"public","items":{"nodes":[],"pageInfo":{"hasNextPage":false}}}}}`)
    case "rename":fmt.Fprint(w,`{"data":{"node":{"id":"L","name":"Public","slug":"public","isPrivate":false,"items":{"nodes":[],"pageInfo":{"hasNextPage":false}}}}}`)
    }
   });defer s.Close()
   c:=newClient(s);c.token="test"
   got:=refreshStarLists(context.Background(),c,[]repository{sample("a")})
   if got.Available||len(got.Lists)!=0{t.Fatal("incomplete or non-public snapshot exposed")}
  })
 }
}

func TestStarListsVerifiedEmpty(t *testing.T){
 s:=serveJSON(t,func(w http.ResponseWriter,r *http.Request){fmt.Fprint(w,`{"data":{"user":{"login":"arran4","lists":{"nodes":[],"pageInfo":{"hasNextPage":false}}}}}`)});defer s.Close()
 c:=newClient(s);c.token="test"
 got,err:=c.collectStarLists(context.Background(),nil)
 if err!=nil||!got.Available||len(got.Lists)!=0{t.Fatalf("verified empty snapshot: %+v %v",got,err)}
}
