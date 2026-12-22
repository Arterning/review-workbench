package api

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aymanbagabas/go-pty"
	"gorm.io/gorm"
)

type terminalSession struct {
	pty  pty.Pty
	repo uint
	mu   sync.Mutex
}

var terminalID = regexp.MustCompile(`^[a-f0-9-]{36}$`)

func terminalShell() (string, []string, error) {
	if runtime.GOOS == "windows" {
		for _, name := range []string{"pwsh.exe", "powershell.exe", "cmd.exe"} {
			if path, err := exec.LookPath(name); err == nil {
				if name == "cmd.exe" {
					return path, []string{"/Q"}, nil
				}
				return path, []string{"-NoLogo"}, nil
			}
		}
		return "", nil, errors.New("未找到可用的 Windows 命令行")
	}
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/sh"
	}
	path, err := exec.LookPath(shell)
	return path, []string{"-i"}, err
}

func terminalRoutes(mux *http.ServeMux, db *gorm.DB, shellFor func() (string, []string, error)) {
	var mu sync.Mutex
	sessions := map[string]*terminalSession{}
	mux.HandleFunc("POST /api/work/terminal/{repo}/{session}/{action}", func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseUint(r.PathValue("repo"), 10, 64)
		key := r.PathValue("session")
		if err != nil || id == 0 || !terminalID.MatchString(key) {
			http.NotFound(w, r)
			return
		}
		action := r.PathValue("action")
		if action != "open" {
			mu.Lock()
			session := sessions[key]
			mu.Unlock()
			if session == nil || session.repo != uint(id) {
				http.NotFound(w, r)
				return
			}
			switch action {
			case "input":
				data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
				if err != nil {
					http.Error(w, "终端输入过长", 400)
					return
				}
				session.mu.Lock()
				_, err = session.pty.Write(data)
				session.mu.Unlock()
				if err != nil {
					http.Error(w, "终端已关闭", 410)
					return
				}
			case "resize":
				var size struct{ Cols, Rows int }
				if !decodeJSON(w, r, &size) {
					return
				}
				if size.Cols < 2 || size.Cols > 500 || size.Rows < 2 || size.Rows > 300 {
					http.Error(w, "终端尺寸无效", 400)
					return
				}
				if session.pty.Resize(size.Cols, size.Rows) != nil {
					http.Error(w, "无法调整终端尺寸", 400)
					return
				}
			default:
				http.NotFound(w, r)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		var repo Repository
		if db.First(&repo, id).Error != nil {
			http.NotFound(w, r)
			return
		}
		root, err := rootPath(r.Context(), repo.Path)
		sameRoot := filepath.Clean(root) == filepath.Clean(repo.Path)
		if runtime.GOOS == "windows" {
			sameRoot = strings.EqualFold(filepath.Clean(root), filepath.Clean(repo.Path))
		}
		if err != nil || !sameRoot {
			http.Error(w, "仓库目录不可用", 400)
			return
		}
		shell, args, err := shellFor()
		if err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		mu.Lock()
		if len(sessions) >= 16 || sessions[key] != nil {
			mu.Unlock()
			http.Error(w, "终端数量已达上限或会话重复", 409)
			return
		}
		console, err := pty.New()
		if err != nil {
			mu.Unlock()
			http.Error(w, "无法创建交互式终端: "+err.Error(), 500)
			return
		}
		session := &terminalSession{pty: console, repo: repo.ID}
		sessions[key] = session
		mu.Unlock()
		defer func() { mu.Lock(); delete(sessions, key); mu.Unlock() }()
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		cmd := console.CommandContext(ctx, shell, args...)
		cmd.Dir = root
		cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor")
		if err := cmd.Start(); err != nil {
			_ = console.Close()
			http.Error(w, "无法启动命令行: "+err.Error(), 500)
			return
		}
		chunks := make(chan []byte, 16)
		go func() {
			defer close(chunks)
			buf := make([]byte, 8192)
			for {
				n, err := console.Read(buf)
				if n > 0 {
					data := append([]byte(nil), buf[:n]...)
					select {
					case chunks <- data:
					case <-ctx.Done():
					}
				}
				if err != nil {
					return
				}
			}
		}()
		done := make(chan struct{})
		go func() { defer close(done); _ = cmd.Wait(); _ = console.Close() }()
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		controller := http.NewResponseController(w)
		if controller.Flush() != nil {
			cancel()
			return
		}
		for {
			select {
			case data, ok := <-chunks:
				if !ok {
					cancel()
					select {
					case <-done:
					case <-time.After(3 * time.Second):
					}
					return
				}
				if _, err := w.Write(data); err != nil {
					cancel()
					return
				}
				if controller.Flush() != nil {
					cancel()
					return
				}
			case <-ctx.Done():
				return
			}
		}
	})
}
