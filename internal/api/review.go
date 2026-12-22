package api

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"gorm.io/gorm"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

type Credential struct {
	ID    uint
	Token string
}
type Submission struct {
	Repository string `json:"repository"`
	Title      string `json:"title"`
	Content    string `json:"content"`
	Agent      string `json:"agent,omitempty"`
	Scope      string `json:"scope,omitempty"`
	Base       string `json:"base_commit,omitempty"`
	Head       string `json:"head_commit,omitempty"`
}
type receipt struct {
	ID uint `json:"review_id"`
}

func local(host string) bool {
	h, _, e := net.SplitHostPort(host)
	return e == nil && (h == "localhost" || net.ParseIP(h).IsLoopback())
}
func Workbench(db *gorm.DB, address string) (http.Handler, error) {
	if err := db.AutoMigrate(&Repository{}, &Review{}, &Credential{}, &AIModelSettings{}, &ChatSession{}, &ChatMessage{}, &ChatMessageContext{}); err != nil {
		return nil, err
	}
	key := Credential{ID: 1}
	if e := db.Attrs(Credential{Token: rand.Text()}).FirstOrCreate(&key).Error; e != nil {
		return nil, e
	}
	server := mcp.NewServer(&mcp.Implementation{Name: "review-workbench", Version: "1.0.0"}, nil)
	mcp.AddTool(server, &mcp.Tool{Name: "submit_review", Description: `Submit a Markdown review for a registered absolute repository path. Inspect git diff and context yourself. Explain changes, rationale, call flow (Mermaid if useful), key code, tradeoffs, reading order, actual verification and evidenced issues. Even with no issues explain the implementation. Use [name](path/from/root.go#L10-L20) links to changed files. Use the user's language. scope working_tree (default, HEAD to disk including untracked) or commits (provide base_commit and head_commit).`}, func(ctx context.Context, _ *mcp.CallToolRequest, in Submission) (*mcp.CallToolResult, receipt, error) {
		var repo Repository
		var zero receipt
		if strings.TrimSpace(in.Title) == "" || strings.TrimSpace(in.Content) == "" {
			return nil, zero, errors.New("标题和正文不能为空")
		}
		if db.Where("path = ?", strings.ReplaceAll(in.Repository, "\\", "/")).First(&repo).Error != nil {
			return nil, zero, errors.New("请先在工作台添加该仓库，使用显示的仓库路径")
		}
		r := Review{Title: in.Title, Content: in.Content, Agent: in.Agent, Scope: in.Scope, Base: in.Base, Head: in.Head}
		if e := snapshot(ctx, repo, &r); e != nil {
			return nil, zero, e
		}
		if e := db.Create(&r).Error; e != nil {
			return nil, zero, e
		}
		return nil, receipt{r.ID}, nil
	})
	transport := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	mux := http.NewServeMux()
	historyRoutes(mux, db)
	commitRoutes(mux, db)
	modelSettingsRoutes(mux, db)
	codeBrowserRoutes(mux, db)
	terminalRoutes(mux, db, terminalShell)
	chatRoutes(mux, db)
	mux.HandleFunc("/mcp", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+key.Token {
			http.Error(w, "unauthorized", 401)
			return
		}
		transport.ServeHTTP(w, r)
	})
	mux.HandleFunc("GET /api/work/config", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]string{"url": "http://" + address + "/mcp", "token": key.Token})
	})
	mux.HandleFunc("GET /api/work/index", func(w http.ResponseWriter, r *http.Request) {
		var repos []Repository
		var reviews []Review
		if db.Find(&repos).Error != nil || db.Omit("Content", "Files").Order("id desc").Find(&reviews).Error != nil {
			http.Error(w, "读取失败", 500)
			return
		}
		writeJSON(w, 200, map[string]any{"repos": repos, "reviews": reviews})
	})
	mux.HandleFunc("POST /api/work/repos", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Path string }
		if json.NewDecoder(r.Body).Decode(&in) != nil {
			http.Error(w, "路径无效", 400)
			return
		}
		path, e := rootPath(r.Context(), in.Path)
		if e != nil {
			http.Error(w, e.Error(), 400)
			return
		}
		repo := Repository{Path: strings.ReplaceAll(path, "\\", "/")}
		if db.Where("path = ?", repo.Path).FirstOrCreate(&repo).Error != nil {
			http.Error(w, "保存失败", 500)
			return
		}
		writeJSON(w, 200, repo)
	})
	mux.HandleFunc("GET /api/work/{kind}/{id}", func(w http.ResponseWriter, r *http.Request) {
		id, e := strconv.ParseUint(r.PathValue("id"), 10, 64)
		if e != nil || id == 0 {
			http.NotFound(w, r)
			return
		}
		var review Review
		switch r.PathValue("kind") {
		case "current":
			var repo Repository
			if db.First(&repo, id).Error != nil {
				http.NotFound(w, r)
				return
			}
			if e := snapshot(r.Context(), repo, &review); e != nil {
				http.Error(w, e.Error(), 400)
				return
			}
		case "reviews":
			if db.First(&review, id).Error != nil {
				http.NotFound(w, r)
				return
			}
		default:
			http.NotFound(w, r)
			return
		}
		writeJSON(w, 200, review)
	})
	mux.HandleFunc("DELETE /api/work/reviews/{id}", func(w http.ResponseWriter, r *http.Request) {
		id, e := strconv.ParseUint(r.PathValue("id"), 10, 64)
		if e != nil || db.Delete(&Review{}, id).Error != nil {
			http.Error(w, "删除失败", 400)
			return
		}
		writeJSON(w, 200, true)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		u, _ := url.Parse(origin)
		if !local(r.RemoteAddr) || !local(r.Host) || (origin != "" && (u == nil || u.Host != r.Host)) || (r.URL.Path != "/mcp" && r.Header.Get("X-Workbench") != "1") {
			http.Error(w, "local only", 403)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 4<<20)
		w.Header().Set("Cache-Control", "no-store")
		mux.ServeHTTP(w, r)
	}), nil
}
