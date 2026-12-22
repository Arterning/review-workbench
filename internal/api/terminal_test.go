package api

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"go-quick/internal/database"
)

func TestRepositoryTerminal(t *testing.T) {
	dir := t.TempDir()
	if _, err := git(context.Background(), dir, "init"); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GO_QUICK_DB", filepath.Join(t.TempDir(), "terminal.db"))
	db, _, err := database.Open()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	if err := db.AutoMigrate(&Repository{}); err != nil {
		t.Fatal(err)
	}
	h := http.NewServeMux()
	terminalRoutes(h, db, func() (string, []string, error) {
		shell, args, err := terminalShell()
		if runtime.GOOS == "windows" && !strings.EqualFold(filepath.Base(shell), "cmd.exe") {
			args = append(args, "-NoProfile", "-NoExit", "-Command", "Remove-Module PSReadLine -ErrorAction SilentlyContinue")
		}
		return shell, args, err
	})
	if err = db.Create(&Repository{Path: filepath.ToSlash(dir)}).Error; err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(h)
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	post := func(path, body string) *http.Response {
		t.Helper()
		req, err := http.NewRequestWithContext(ctx, "POST", server.URL+"/api/work/terminal/1/"+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-Workbench", "1")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	first := "00000000-0000-4000-8000-000000000001/"
	second := "00000000-0000-4000-8000-000000000002/"
	a := post(first+"open", "")
	defer a.Body.Close()
	b := post(second+"open", "")
	defer b.Body.Close()
	if a.StatusCode != 200 || b.StatusCode != 200 {
		t.Fatalf("terminal open status: %s, %s", a.Status, b.Status)
	}
	output := make(chan string, 2)
	for _, res := range []*http.Response{a, b} {
		go func(r *http.Response) { content, _ := io.ReadAll(r.Body); output <- string(content) }(res)
	}
	shell, _, _ := terminalShell()
	command := "pwd; printf '%s%s\n' 'TERM-' 'CHECK'; exit\r"
	if runtime.GOOS == "windows" {
		if strings.EqualFold(filepath.Base(shell), "cmd.exe") {
			command = "cd\recho TERM-CHECK\rexit\r"
		} else {
			command = "Get-Location; Write-Output ('TERM-' + 'CHECK'); exit\r"
		}
	}
	for _, key := range []string{first, second} {
		res := post(key+"resize", `{"cols":100,"rows":25}`)
		res.Body.Close()
		if res.StatusCode != 204 {
			t.Fatal(res.Status)
		}
		res = post(key+"input", command)
		res.Body.Close()
		if res.StatusCode != 204 {
			t.Fatal(res.Status)
		}
	}
	for range 2 {
		select {
		case text := <-output:
			if !strings.Contains(text, "TERM-CHECK") || !strings.Contains(strings.ToLower(text), strings.ToLower(filepath.Base(dir))) {
				t.Fatalf("unexpected terminal output: %q", text)
			}
		case <-ctx.Done():
			t.Fatal("terminal did not exit")
		}
	}
}
