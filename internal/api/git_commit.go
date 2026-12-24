package api

import (
	"context"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
)

func commitRoutes(mux *http.ServeMux, db *gorm.DB) {
	var running sync.Map
	mux.HandleFunc("POST /api/work/git/{id}/commit", func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
		var repo Repository
		if err != nil || id == 0 || db.First(&repo, id).Error != nil {
			http.NotFound(w, r)
			return
		}
		var input struct{ Message string }
		if !decodeJSON(w, r, &input) {
			return
		}
		message := strings.TrimSpace(input.Message)
		if message == "" || len(message) > 16000 || strings.ContainsRune(message, 0) {
			http.Error(w, "请输入有效的提交说明", 400)
			return
		}
		if _, busy := running.LoadOrStore(repo.Path, true); busy {
			http.Error(w, "该仓库正在提交", 409)
			return
		}
		defer running.Delete(repo.Path)
		// Allow Git to finish once an explicit commit has been requested.
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		run := func(args ...string) (string, error) {
			cmd := exec.CommandContext(ctx, "git", append([]string{"-C", repo.Path}, args...)...)
			prepareGitProcess(cmd)
			cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "GCM_INTERACTIVE=never")
			out, err := cmd.CombinedOutput()
			return strings.TrimSpace(string(out)), err
		}
		branch, err := run("symbolic-ref", "--quiet", "--short", "HEAD")
		if err != nil {
			http.Error(w, "当前处于 detached HEAD，请先在 Git 中切换到分支", 400)
			return
		}
		status, err := run("status", "--porcelain", "--untracked-files=normal")
		if err != nil {
			http.Error(w, "读取工作区失败\n"+status, 400)
			return
		}
		if status == "" {
			http.Error(w, "没有需要提交的变更", 400)
			return
		}
		unmerged, err := run("ls-files", "--unmerged")
		if err != nil || unmerged != "" {
			http.Error(w, "请先解决 Git 合并冲突，再提交全部变更", 400)
			return
		}
		if out, err := run("add", "-A", "--", ":/"); err != nil {
			http.Error(w, "暂存失败\n"+out, 400)
			return
		}
		if out, err := run("commit", "-m", message); err != nil {
			http.Error(w, "提交未完成，请检查 Git 错误。已暂存的变更会保留。\n"+out, 400)
			return
		}
		sha, err := run("rev-parse", "HEAD")
		if err != nil {
			http.Error(w, "提交命令已完成，但无法读取 SHA，请刷新历史确认", 500)
			return
		}
		writeJSON(w, 200, map[string]string{"sha": sha, "branch": branch})
	})
}
