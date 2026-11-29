package main

import (
 "context"
 "fmt"
 "net/http"
 "testing"
)

func TestReleaseBatchPublicAndMissing(t *testing.T) {
 a,b:=sample("a"),sample("b")
 server:=serveJSON(t,func(w http.ResponseWriter,r *http.Request){
  if r.URL.Path!="/graphql"||r.Header.Get("Authorization")!="Bearer test"{t.Error("unexpected request")}
  fmt.Fprint(w,`{"data":{"nodes":[{"id":"R_test_a","nameWithOwner":"arran4/a","isPrivate":false,"latestRelease":{"tagName":"v1","publishedAt":"2026-11-17T00:00:00Z","url":"https://github.com/arran4/a/releases/tag/v1"}},{"id":"R_test_b","nameWithOwner":"arran4/b","isPrivate":false,"latestRelease":null}]}}`)
 });defer server.Close()
 c:=newClient(server);c.token="test"
 repos:=[]repository{a,b}
 enrichReleases(context.Background(),c,t.TempDir(),repos)
 if !repos[0].ReleaseChecked||repos[0].LatestRelease==nil||repos[0].LatestRelease.Tag!="v1"||!repos[1].ReleaseChecked||repos[1].LatestRelease!=nil{t.Fatalf("unexpected release metadata: %+v",repos)}
}

func TestReleaseBatchRejectsPrivate(t *testing.T) {
 server:=serveJSON(t,func(w http.ResponseWriter,r *http.Request){fmt.Fprint(w,`{"data":{"nodes":[{"id":"R_test_a","nameWithOwner":"arran4/a","isPrivate":true,"latestRelease":null}]}}`)});defer server.Close()
 c:=newClient(server);c.token="test"
 if _,err:=c.releaseBatch(context.Background(),[]repository{sample("a")});err==nil{t.Fatal("private record accepted")}
}
