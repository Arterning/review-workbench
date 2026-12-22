package api

import (
	"context"
	"encoding/json"
	"fmt"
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
	var tree []string
	do("GET", "code/1/tree", "", &tree)
	if len(tree) != 2 {
		t.Fatalf("unexpected code tree: %v", tree)
	}
	var source File
	do("GET", "code/1/file?path=app.go", "", &source)
	if source.New != "after" {
		t.Fatal("code browser did not read current source")
	}
	var modelSettings AIModelSettings
	do("GET", "model-settings", "", &modelSettings)
	if modelSettings.Model != "" {
		t.Fatal("unexpected initial model")
	}
	do("PUT", "model-settings", `{"baseURL":"http://localhost:1234/v1/","model":"local-model","apiKey":"test-key"}`, &modelSettings)
	var persisted AIModelSettings
	do("GET", "model-settings", "", &persisted)
	if persisted.BaseURL != "http://localhost:1234/v1" || persisted.Model != "local-model" || persisted.APIKey != "test-key" {
		t.Fatal("model settings were not persisted")
	}
	modelServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			Messages []modelMessage
			Stream   bool
		}
		if r.URL.Path != "/chat/completions" || r.Header.Get("Authorization") != "Bearer test-key" || json.NewDecoder(r.Body).Decode(&input) != nil {
			http.Error(w, "invalid model request", 400)
			return
		}
		if !input.Stream {
			fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","tool_calls":[{"id":"call1","type":"function","function":{"name":"list_files","arguments":"{}"}}]}}]}`)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		last := input.Messages[len(input.Messages)-1]
		if strings.Contains(last.Content, "stop test") {
			fmt.Fprint(w, "data: "+`{"choices":[{"delta":{"content":"partial"}}]}`+"\n\n")
			w.(http.Flusher).Flush()
			<-r.Context().Done()
			return
		}
		if last.Role == "tool" {
			if !strings.Contains(last.Content, "after") {
				t.Errorf("unexpected tool result: %s", last.Content)
			}
			fmt.Fprint(w, "data: "+`{"choices":[{"delta":{"content":"Code explained."},"finish_reason":"stop"}]}`+"\n\ndata: [DONE]\n\n")
			return
		}
		if !strings.Contains(last.Content, "after") {
			t.Error("missing source context")
		}
		fmt.Fprint(w, "data: "+`{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call1","type":"function","function":{"name":"read_file","arguments":"{\"path\":\"app.go\"}"}}]},"finish_reason":"tool_calls"}]}`+"\n\ndata: [DONE]\n\n")
	}))
	defer modelServer.Close()
	modelBody, _ := json.Marshal(AIModelSettings{BaseURL: modelServer.URL, Model: "test", APIKey: "test-key"})
	do("PUT", "model-settings", string(modelBody), &persisted)
	var testResult struct{ Tools bool }
	do("POST", "model-settings/test", string(modelBody), &testResult)
	if !testResult.Tools {
		t.Fatal("tool capability not detected")
	}
	var conversation ChatSession
	do("POST", "chat/1/sessions", "", &conversation)
	chatPath := fmt.Sprintf("chat/1/sessions/%d", conversation.ID)
	req, _ := http.NewRequest("POST", srv.URL+"/api/work/"+chatPath, strings.NewReader(`{"question":"Explain","path":"app.go","start":1,"end":1,"selection":"after"}`))
	req.Header.Set("X-Workbench", "1")
	response, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	stream, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if response.StatusCode != 200 || !strings.Contains(string(stream), "Code explained.") || !strings.Contains(string(stream), "read_file") {
		t.Fatal(string(stream))
	}
	var history struct {
		Messages []ChatMessage
		Contexts []ChatMessageContext
	}
	do("GET", chatPath, "", &history)
	if len(history.Messages) != 2 || history.Messages[1].Status != "complete" || len(history.Contexts) != 1 || history.Contexts[0].Code != "after" {
		t.Fatal(history)
	}
	req, _ = http.NewRequest("POST", srv.URL+"/api/work/"+chatPath, strings.NewReader(`{"question":"stop test"}`))
	req.Header.Set("X-Workbench", "1")
	response, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	decoder := json.NewDecoder(response.Body)
	for {
		var event map[string]string
		if err = decoder.Decode(&event); err != nil {
			t.Fatal(err)
		}
		if event["type"] == "delta" {
			break
		}
	}
	var stopped bool
	do("POST", chatPath+"/stop", "", &stopped)
	_, _ = io.Copy(io.Discard, response.Body)
	response.Body.Close()
	do("GET", chatPath, "", &history)
	if !stopped || len(history.Messages) != 4 || history.Messages[3].Status != "stopped" || history.Messages[3].Content != "partial" {
		t.Fatal(history)
	}
	t.Run("history", func(t *testing.T) {
		run("branch", "browse-test")
		var branches struct{ Refs []string }
		do("GET", "git/1/branches", "", &branches)
		if len(branches.Refs) < 2 {
			t.Fatal(branches)
		}
		var logs page
		do("GET", "git/1/log?ref=refs/heads/browse-test&skip=0", "", &logs)
		if len(logs.Items) != 1 || logs.More {
			t.Fatal(logs)
		}
		sha := logs.Items[0].SHA
		var details struct{ Files []historyPath }
		do("GET", "git/1/commit?sha="+sha, "", &details)
		if len(details.Files) != 1 || details.Files[0].Status != "A" {
			t.Fatal(details)
		}
		var file File
		do("GET", "git/1/file?sha="+sha+"&path=app.go", "", &file)
		if file.Old != "" || file.New != "before" {
			t.Fatal(file)
		}
		if branch, _ := git(ctx, dir, "branch", "--show-current"); strings.TrimSpace(branch) == "browse-test" {
			t.Fatal("unexpected checkout")
		}
	})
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
	run("add", ".")
	run("-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", "commit", "-m", "second")
	var logs page
	do("GET", "git/1/log?skip=0", "", &logs)
	if len(logs.Items) != 2 {
		t.Fatal(logs)
	}
	var f File
	do("GET", "git/1/file?sha="+logs.Items[0].SHA+"&path=app.go", "", &f)
	if f.Old != "before" || f.New != "later" {
		t.Fatal(f)
	}
	var next page
	for query, want := range map[string]int{"SECOND": 1, "test": 2, logs.Items[1].SHA[:10]: 1, "no-match": 0, ".*": 0, "test&skipUnused=0": 2} {
		var results page
		do("GET", "git/1/log?skip=0&q="+query, "", &results)
		if len(results.Items) != want {
			t.Errorf("query %s: %+v", query, results)
		}
	}
	var filtered page
	do("GET", "git/1/log?skip=1&q=test", "", &filtered)
	if len(filtered.Items) != 1 || filtered.Items[0].SHA != logs.Items[1].SHA {
		t.Fatal(filtered)
	}
	do("GET", "git/1/log?skip=1", "", &next)
	if len(next.Items) != 1 || next.Items[0].SHA != logs.Items[1].SHA {
		t.Fatal(next)
	}
	run("config", "user.name", "Test")
	run("config", "user.email", "test@example.org")
	run("config", "commit.gpgsign", "false")
	write("app.go", "staged")
	run("add", "app.go")
	write("app.go", "latest")
	write("created.txt", "new file")
	if err := os.Remove(filepath.Join(dir, "new.txt")); err != nil {
		t.Fatal(err)
	}
	var committed struct{ SHA, Branch string }
	do("POST", "git/1/commit", `{"message":"All working tree changes"}`, &committed)
	if committed.SHA == "" || committed.Branch == "" {
		t.Fatal(committed)
	}
	if status, err := git(ctx, dir, "status", "--porcelain"); err != nil || status != "" {
		t.Fatal(status, err)
	}
	if content, err := git(ctx, dir, "show", "HEAD:app.go"); err != nil || content != "latest" {
		t.Fatal(content, err)
	}
	if content, err := git(ctx, dir, "show", "HEAD:created.txt"); err != nil || content != "new file" {
		t.Fatal(content, err)
	}
	if _, err := git(ctx, dir, "show", "HEAD:new.txt"); err == nil {
		t.Fatal("deleted file was retained")
	}
}
