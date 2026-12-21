package api

import (
	"context"
	"encoding/json"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"go-quick/internal/database"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type authTransport string

func (a authTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r.Header.Set("Authorization", "Bearer "+string(a))
	return http.DefaultTransport.RoundTrip(r)
}
func TestReview(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	t.Setenv("GO_QUICK_DB", filepath.Join(t.TempDir(), "test.db"))
	db, _, err := database.Open()
	if err != nil {
		t.Fatal(err)
	}
	sql, _ := db.DB()
	defer sql.Close()
	h, err := Workbench(db, "127.0.0.1:17890")
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	defer srv.Close()
	do := func(method, path, body string, out any) {
		req, _ := http.NewRequest(method, srv.URL+"/api/work/"+path, strings.NewReader(body))
		req.Header.Set("X-Workbench", "1")
		res, e := http.DefaultClient.Do(req)
		if e != nil {
			t.Fatal(e)
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			msg, _ := io.ReadAll(res.Body)
			t.Fatal(path, res.Status, string(msg))
		}
		if e = json.NewDecoder(res.Body).Decode(out); e != nil {
			t.Fatal(e)
		}
	}
	run := func(args ...string) {
		if _, e := git(ctx, dir, args...); e != nil {
			t.Fatal(args, e)
		}
	}
	run("init")
	write := func(name, s string) {
		if e := os.WriteFile(filepath.Join(dir, name), []byte(s), 0600); e != nil {
			t.Fatal(e)
		}
	}
	write("app.go", "before")
	run("add", ".")
	run("-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", "commit", "-m", "initial")
	write("app.go", "after")
	write("new.txt", "new")
	var repo Repository
	body, _ := json.Marshal(Repository{Path: dir})
	do("POST", "repos", string(body), &repo)
	var key Credential
	db.First(&key)
	c := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	session, e := c.Connect(ctx, &mcp.StreamableClientTransport{Endpoint: srv.URL + "/mcp", HTTPClient: &http.Client{Transport: authTransport(key.Token)}}, nil)
	if e != nil {
		t.Fatal(e)
	}
	defer session.Close()
	result, e := session.CallTool(ctx, &mcp.CallToolParams{Name: "submit_review", Arguments: Submission{Repository: repo.Path, Title: "review", Content: "# Test"}})
	if e != nil {
		t.Fatal(e)
	}
	if result.IsError {
		t.Fatal(result.Content[0])
	}
	write("app.go", "later")
	var r Review
	do("GET", "reviews/1", "", &r)
	if len(r.Files) != 2 || r.Files[0].Old != "before" || r.Files[0].New != "after" || r.Content != "# Test" {
		t.Fatal(r)
	}
	var ok bool
	do("DELETE", "reviews/1", "", &ok)
	var count int64
	db.Model(&Review{}).Count(&count)
	if !ok || count != 0 {
		t.Fatal(count)
	}
}
