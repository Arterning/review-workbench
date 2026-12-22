package api

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"
)

func codeBrowserRoutes(mux *http.ServeMux, db *gorm.DB) {
	mux.HandleFunc("GET /api/work/code/{id}/{action}", func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
		var repo Repository
		if err != nil || id == 0 || db.First(&repo, id).Error != nil {
			http.NotFound(w, r)
			return
		}
		files, err := git(r.Context(), repo.Path, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
		if err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		root, err := os.OpenRoot(repo.Path)
		if err != nil {
			http.Error(w, "无法打开仓库", 400)
			return
		}
		defer root.Close()
		paths := make([]string, 0)
		seen := make(map[string]bool)
		for _, path := range strings.Split(files, "\x00") {
			if path == "" || seen[path] || sensitive(path) || !filepath.IsLocal(path) {
				continue
			}
			seen[path] = true
			paths = append(paths, path)
		}
		switch r.PathValue("action") {
		case "tree":
			writeJSON(w, 200, paths)
		case "file":
			path := r.URL.Query().Get("path")
			if !seen[path] {
				http.NotFound(w, r)
				return
			}
			info, err := root.Lstat(path)
			if err != nil || !info.Mode().IsRegular() || info.Size() > 2<<20 {
				http.Error(w, "文件已删除、为非普通文件或超过 2 MiB", 400)
				return
			}
			file, err := root.Open(path)
			if err != nil {
				http.Error(w, "无法读取文件", 400)
				return
			}
			defer file.Close()
			content, err := io.ReadAll(io.LimitReader(file, (2<<20)+1))
			if err != nil || len(content) > 2<<20 || !utf8.Valid(content) || strings.ContainsRune(string(content), 0) {
				http.Error(w, "二进制文件、不可读或超过 2 MiB", 400)
				return
			}
			writeJSON(w, 200, File{Path: path, New: string(content), Status: "M"})
		default:
			http.NotFound(w, r)
		}
	})
}
