package api

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

type Repository struct {
	ID   uint
	Path string `gorm:"uniqueIndex"`
}
type Review struct {
	ID                                               uint
	RepositoryID                                     uint
	Title, Agent, Content, Scope, Base, Head, Branch string
	CreatedAt                                        time.Time
	Files                                            []File `gorm:"serializer:json"`
}
type File struct{ Path, Old, New, Status, Warning string }

func git(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", append([]string{"-c", "core.fsmonitor=false", "-C", dir}, args...)...)
	var out bytes.Buffer
	cmd.Stdout = &limitedBuffer{&out}
	if err := cmd.Run(); err != nil {
		return "", errors.New("Git 读取失败，请检查仓库、版本及文件大小")
	}
	return out.String(), nil
}

type limitedBuffer struct{ Buffer *bytes.Buffer }

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if b.Buffer.Len()+len(p) > 2<<20 {
		return 0, errors.New("too large")
	}
	return b.Buffer.Write(p)
}
func rootPath(ctx context.Context, path string) (string, error) {
	if !filepath.IsAbs(path) {
		return "", errors.New("请输入仓库绝对路径")
	}
	root, err := git(ctx, path, "rev-parse", "--show-toplevel")
	if err != nil {
		return "", err
	}
	return filepath.Clean(filepath.FromSlash(strings.TrimRight(root, "\r\n"))), nil
}

func snapshot(ctx context.Context, repo Repository, r *Review) error {
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	dir := repo.Path
	branch, _ := git(ctx, dir, "branch", "--show-current")
	r.Branch = strings.TrimSpace(branch)
	r.RepositoryID = repo.ID
	r.Files = []File{}
	var err error
	resolve := func(ref string) (string, error) {
		s, e := git(ctx, dir, "rev-parse", "--verify", "--end-of-options", ref+"^{commit}")
		return strings.TrimSpace(s), e
	}
	if r.Scope == "" {
		r.Scope = "working_tree"
	}
	if r.Base == "" {
		r.Base, err = resolve("HEAD")
		if err != nil {
			if r.Branch == "" {
				return err
			}
			r.Base, err = git(ctx, dir, "hash-object", "-t", "tree", "--stdin")
			r.Base = strings.TrimSpace(r.Base)
		}
	} else {
		r.Base, err = resolve(r.Base)
	}
	if err != nil {
		return err
	}
	args := []string{"diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-status", "-z", r.Base}
	switch r.Scope {
	case "commits":
		r.Head, err = resolve(r.Head)
		if err != nil {
			return err
		}
		args = append(args, r.Head)
	case "working_tree":
		r.Head = ""
	default:
		return errors.New("scope 仅支持 working_tree 或 commits")
	}
	paths, err := git(ctx, dir, append(args, "--")...)
	if err != nil {
		return err
	}
	status := map[string]string{}
	entries := strings.Split(paths, "\x00")
	paths = ""
	var names strings.Builder
	for i := 0; i+1 < len(entries); i += 2 {
		status[entries[i+1]] = entries[i]
		names.WriteString(entries[i+1])
		names.WriteByte(0)
	}
	paths = names.String()
	if r.Head == "" {
		others, e := git(ctx, dir, "ls-files", "--others", "--exclude-standard", "-z")
		if e != nil {
			return e
		}
		paths += others
	}
	root, e := os.OpenRoot(dir)
	if e != nil {
		return e
	}
	defer root.Close()
	seen := map[string]bool{}
	remaining := 16 << 20
	for _, p := range strings.Split(paths, "\x00") {
		if p == "" || seen[p] {
			continue
		}
		seen[p] = true
		if len(seen) > 500 {
			return errors.New("变更超过 500 个文件，请缩小范围")
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		f := File{Path: p, Status: status[p]}
		if f.Status == "" {
			f.Status = "A"
		}
		name := strings.ToLower(filepath.Base(p))
		if strings.HasPrefix(name, ".env") || strings.HasSuffix(name, ".pem") || strings.HasSuffix(name, ".key") || strings.HasPrefix(name, "id_rsa") {
			f.Warning = "敏感文件已跳过"
		} else {
			var old string
			var oldErr error
			if f.Status != "A" {
				old, oldErr = git(ctx, dir, "cat-file", "blob", r.Base+":"+p)
			}
			var next string
			var newErr error
			if f.Status == "D" {
				next = ""
			} else if r.Head != "" {
				next, newErr = git(ctx, dir, "cat-file", "blob", r.Head+":"+p)
			} else {
				info, statErr := root.Lstat(p)
				newErr = statErr
				if statErr == nil {
					if !info.Mode().IsRegular() || info.Size() > 2<<20 {
						f.Warning = "非普通文件或超过 2 MiB"
					} else {
						var file *os.File
						file, newErr = root.Open(p)
						if newErr == nil {
							var b []byte
							b, newErr = io.ReadAll(io.LimitReader(file, 2<<20))
							file.Close()
							next = string(b)
						}
					}
				} else if !errors.Is(statErr, os.ErrNotExist) {
					f.Warning = "无法读取文件"
				}
			}
			if oldErr != nil || newErr != nil || !utf8.ValidString(old) || !utf8.ValidString(next) || strings.Contains(old+next, "\x00") || len(old)+len(next) > remaining {
				f.Warning = "二进制、不可读或超过快照限制"
			}
			if f.Warning == "" {
				f.Old = old
				f.New = next
				remaining -= len(old) + len(next)
			}
		}
		r.Files = append(r.Files, f)
	}
	return ctx.Err()
}
