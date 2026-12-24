package api

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"gorm.io/gorm"
	"net/http"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

type commitInfo struct{ SHA, Parents, Author, Date, Subject, Refs string }

const format = "--format=%H%x00%P%x00%an%x00%aI%x00%s%x00%D"

var fullHash = regexp.MustCompile("^(?:[a-f0-9]{40}|[a-f0-9]{64})$")

func historyRoutes(mux *http.ServeMux, db *gorm.DB) {
	mux.HandleFunc("GET /api/work/git/{id}/{action}", func(w http.ResponseWriter, r *http.Request) {
		id, e := strconv.ParseUint(r.PathValue("id"), 10, 64)
		var repo Repository
		if e != nil || id == 0 || db.First(&repo, id).Error != nil {
			http.NotFound(w, r)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
		defer cancel()
		data, e := history(ctx, repo.Path, r)
		if e != nil {
			http.Error(w, e.Error(), 400)
			return
		}
		writeJSON(w, 200, data)
	})
}

func history(ctx context.Context, dir string, r *http.Request) (any, error) {
	q := r.URL.Query()
	run := func(args ...string) (string, error) { return git(ctx, dir, args...) }
	invalid := errors.New("无效的提交、分支或分页参数")
	switch r.PathValue("action") {
	case "branches":
		refs, e := run("for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes")
		if e != nil {
			return nil, e
		}
		current, _ := run("branch", "--show-current")
		return map[string]any{"current": strings.TrimSpace(current), "refs": strings.Fields(refs)}, nil
	case "log":
		ref := q.Get("ref")
		skip, e := strconv.ParseUint(q.Get("skip"), 10, 32)
		if e != nil {
			return nil, invalid
		}
		if ref == "" {
			ref = "HEAD"
		}
		if ref != "HEAD" && !fullHash.MatchString(ref) && !strings.HasPrefix(ref, "refs/heads/") && !strings.HasPrefix(ref, "refs/remotes/") {
			return nil, invalid
		}
		if !fullHash.MatchString(ref) && ref != "HEAD" {
			if _, e := run("check-ref-format", ref); e != nil {
				return nil, invalid
			}
		}
		if query := strings.ToLower(strings.TrimSpace(q.Get("q"))); query != "" {
			return searchLog(ctx, dir, ref, query, skip)
		}
		out, e := run("log", "--no-show-signature", "--decorate=short", "-z", format, "--max-count=51", "--skip="+strconv.FormatUint(skip, 10), ref, "--")
		if e != nil {
			if ref == "HEAD" {
				if _, err := run("rev-parse", "--verify", "HEAD"); err != nil {
					return page{}, nil
				}
			}
			return nil, e
		}
		list, e := parseLog(out)
		if e != nil {
			return nil, e
		}
		return page{list[:min(50, len(list))], len(list) > 50}, nil
	case "commit", "file":
		sha := q.Get("sha")
		if !fullHash.MatchString(sha) {
			return nil, invalid
		}
		out, e := run("log", "--no-show-signature", "--decorate=short", "-z", format, "-1", sha, "--")
		if e != nil {
			return nil, e
		}
		list, e := parseLog(out)
		if e != nil || len(list) != 1 || list[0].SHA != sha {
			return nil, invalid
		}
		c := list[0]
		parent, _, _ := strings.Cut(c.Parents, " ")
		args := []string{"diff-tree", "--root", "--no-commit-id", "--no-ext-diff", "--no-textconv", "-r", "-M", "--name-status", "-z"}
		if parent != "" {
			args = append(args, parent)
		}
		raw, e := run(append(args, sha, "--")...)
		if e != nil {
			return nil, e
		}
		fields := strings.Split(raw, "\x00")
		files := []historyPath{}
		for i := 0; i+1 < len(fields); {
			status, p := fields[i], fields[i+1]
			i += 2
			old := p
			if strings.HasPrefix(status, "R") && i < len(fields) {
				p = fields[i]
				i++
				status = "R"
			}
			files = append(files, historyPath{p, old, status})
		}
		if r.PathValue("action") == "commit" {
			return map[string]any{"info": c, "files": files}, nil
		}
		for _, f := range files {
			if f.Path != q.Get("path") {
				continue
			}
			result := File{Path: f.Path, Status: f.Status}
			if sensitive(f.Path) || sensitive(f.OldPath) {
				result.Warning = "敏感文件已跳过"
				return result, nil
			}
			if f.Status != "A" {
				result.Old, e = run("cat-file", "blob", parent+":"+f.OldPath)
			}
			if e == nil && f.Status != "D" {
				result.New, e = run("cat-file", "blob", sha+":"+f.Path)
			}
			if e != nil || !utf8.ValidString(result.Old) || !utf8.ValidString(result.New) || strings.Contains(result.Old+result.New, "\x00") {
				result.Old = ""
				result.New = ""
				result.Warning = "二进制文件、子模块、不可读或超过 2 MiB"
			}
			return result, nil
		}
	}
	return nil, invalid
}

// Stream the full message, but only send matching commit summaries to the UI.
func searchLog(ctx context.Context, dir, ref, query string, skip uint64) (page, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", "-C", dir, "log", "--no-show-signature", "--decorate=short", "-z", format+"%x00%B", ref, "--")
	prepareGitProcess(cmd)
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return page{}, err
	}
	if err = cmd.Start(); err != nil {
		return page{}, err
	}
	scan := bufio.NewScanner(pipe)
	scan.Buffer(nil, 8<<20)
	scan.Split(func(data []byte, eof bool) (int, []byte, error) {
		if i := bytes.IndexByte(data, 0); i >= 0 {
			return i + 1, data[:i], nil
		}
		return 0, nil, nil
	})
	var result page
	var fields [7]string
	n := 0
	for scan.Scan() {
		fields[n] = scan.Text()
		n++
		if n != len(fields) {
			continue
		}
		n = 0
		if !strings.HasPrefix(fields[0], query) && !strings.Contains(strings.ToLower(fields[2]), query) && !strings.Contains(strings.ToLower(fields[6]), query) {
			continue
		}
		if skip > 0 {
			skip--
			continue
		}
		if len(result.Items) == 50 {
			result.More = true
			cancel()
			_ = cmd.Wait()
			return result, nil
		}
		result.Items = append(result.Items, commitInfo{fields[0], fields[1], fields[2], fields[3], fields[4], fields[5]})
	}
	if scan.Err() != nil {
		cancel()
	}
	if err = cmd.Wait(); err != nil || n != 0 || scan.Err() != nil {
		return page{}, errors.New("无法搜索该分支，请检查提交历史或刷新重试")
	}
	return result, nil
}

type page struct {
	Items []commitInfo
	More  bool
}
type historyPath struct{ Path, OldPath, Status string }

func parseLog(out string) ([]commitInfo, error) {
	fields := strings.Split(strings.TrimSuffix(out, "\x00"), "\x00")
	if out == "" {
		return nil, nil
	}
	if len(fields)%6 != 0 {
		return nil, errors.New("无法解析提交历史")
	}
	list := []commitInfo{}
	for i := 0; i < len(fields); i += 6 {
		list = append(list, commitInfo{fields[i], fields[i+1], fields[i+2], fields[i+3], fields[i+4], fields[i+5]})
	}
	return list, nil
}
func sensitive(p string) bool {
	name := strings.ToLower(filepath.Base(p))
	return strings.HasPrefix(name, ".env") || strings.HasSuffix(name, ".pem") || strings.HasSuffix(name, ".key") || strings.HasPrefix(name, "id_rsa")
}
