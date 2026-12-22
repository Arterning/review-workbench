package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

type chatRepository struct {
	root    *os.Root
	paths   []string
	allowed map[string]bool
}

func openChatRepository(ctx context.Context, dir string) (*chatRepository, error) {
	raw, err := git(ctx, dir, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	repo := &chatRepository{root: root, allowed: map[string]bool{}}
	for _, p := range strings.Split(raw, "\x00") {
		if p == "" || !filepath.IsLocal(p) || sensitive(p) || repo.allowed[p] {
			continue
		}
		repo.allowed[p] = true
		repo.paths = append(repo.paths, p)
	}
	return repo, nil
}
func (r *chatRepository) read(path string) (string, error) {
	if !r.allowed[path] {
		return "", fmt.Errorf("文件不可访问")
	}
	info, err := r.root.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 2<<20 {
		return "", fmt.Errorf("文件不可读或过大")
	}
	f, err := r.root.Open(path)
	if err != nil {
		return "", fmt.Errorf("文件不可读")
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, (2<<20)+1))
	if err != nil || len(b) > 2<<20 || !utf8.Valid(b) || strings.ContainsRune(string(b), 0) {
		return "", fmt.Errorf("文件不是可读文本")
	}
	return string(b), nil
}
func toolSchema(name, description string, properties map[string]any, required []string) any {
	return map[string]any{"type": "function", "function": map[string]any{"name": name, "description": description, "parameters": map[string]any{"type": "object", "properties": properties, "required": required}}}
}

var stringSchema = map[string]string{"type": "string"}
var intSchema = map[string]string{"type": "integer"}
var repositoryTools = []any{
	toolSchema("list_files", "List repository-relative paths. Optional prefix and offset.", map[string]any{"prefix": stringSchema, "offset": intSchema}, []string{}),
	toolSchema("read_file", "Read numbered source lines from a repository-relative path.", map[string]any{"path": stringSchema, "start_line": intSchema, "end_line": intSchema}, []string{"path"}),
	toolSchema("search_code", "Search literal text in readable repository files.", map[string]any{"query": stringSchema}, []string{"query"}),
}

func (r *chatRepository) tool(ctx context.Context, call toolCall) string {
	var a struct {
		Path, Prefix, Query string
		Offset              int
		Start               int `json:"start_line"`
		End                 int `json:"end_line"`
	}
	if json.Unmarshal([]byte(call.Function.Arguments), &a) != nil {
		return "Invalid arguments"
	}
	var out strings.Builder
	switch call.Function.Name {
	case "list_files":
		count := 0
		for _, p := range r.paths {
			if !strings.HasPrefix(p, a.Prefix) {
				continue
			}
			if a.Offset > 0 {
				a.Offset--
				continue
			}
			if count == 500 || out.Len()+len(p) > 24000 {
				out.WriteString("\n[more paths; paginate]")
				break
			}
			fmt.Fprintln(&out, p)
			count++
		}
	case "read_file":
		text, err := r.read(a.Path)
		if err != nil {
			return err.Error()
		}
		lines := strings.Split(text, "\n")
		start := max(1, a.Start)
		end := a.End
		if end <= 0 {
			end = start + 199
		}
		end = min(end, start+399, len(lines))
		for i := start; i <= end; i++ {
			if out.Len()+len(lines[i-1]) > 32000 {
				out.WriteString("\n[truncated]")
				break
			}
			fmt.Fprintf(&out, "%d: %s\n", i, lines[i-1])
		}
	case "search_code":
		if strings.TrimSpace(a.Query) == "" {
			return "Query required"
		}
		count := 0
		scanned := 0
		for _, p := range r.paths {
			if ctx.Err() != nil {
				return "Cancelled"
			}
			if scanned >= 64<<20 {
				out.WriteString("\n[search size limit reached]")
				break
			}
			text, err := r.read(p)
			if err != nil {
				continue
			}
			scanned += len(text)
			for i, line := range strings.Split(text, "\n") {
				if !strings.Contains(strings.ToLower(line), strings.ToLower(a.Query)) {
					continue
				}
				if count >= 30 || out.Len()+len(line)+len(p) > 24000 {
					return out.String() + "\n[more matches]"
				}
				fmt.Fprintf(&out, "%s:%d: %s\n", p, i+1, line)
				count++
			}
		}
	default:
		return "Unknown tool"
	}
	return out.String()
}
