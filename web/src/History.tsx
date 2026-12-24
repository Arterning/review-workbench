import { useEffect, useState, useRef, type ReactNode } from "react"
import { BookOpen, Copy, GitBranch, RefreshCw } from "lucide-react"
import { Code, type Change, type DiffFileNavigation } from "./Reader"

type Commit = {
  SHA: string
  Parents: string
  Author: string
  Date: string
  Subject: string
  Refs: string
}
type Entry = { Path: string; OldPath?: string; Status: string }
type Report = { ID: number; Title: string; Head: string; Base: string }
type Props = {
  id: number
  reports: Report[]
  target: string
  read: (n: number) => void
  selector: ReactNode
}
type Page = { Items: Commit[] | null; More: boolean }
const empty = { path: "", start: 0, end: 0 }
async function load<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await fetch("/api/work/" + path, {
    headers: { "X-Workbench": "1" },
    signal,
  })
  if (!res.ok) throw Error(await res.text())
  return res.json()
}
function useData<T>(path: string): { value?: T; error?: string } {
  const [state, set] = useState<{ path: string; value?: T; error?: string }>()
  useEffect(() => {
    const ac = new AbortController()
    load<T>(path, ac.signal)
      .then((value) => set({ path, value }))
      .catch((e) => {
        if (!ac.signal.aborted) set({ path, error: String(e) })
      })
    return () => ac.abort()
  }, [path])
  return state?.path === path ? state : {}
}
function matches(c: Commit, reports: Report[]) {
  return reports.filter(
    (r) => r.Head === c.SHA && r.Base === c.Parents.split(" ")[0]
  )
}
export function History(props: Props) {
  const [version, bump] = useState(0)
  const [branch, setBranch] = useState(props.target)
  const [sha, select] = useState(props.target)
  const [input, typeQuery] = useState("")
  const [query, search] = useState("")
  const [commitMessage, setCommitMessage] = useState("")
  const [committing, setCommitting] = useState(false)
  const [commitError, setCommitError] = useState("")
  const [commitNotice, setCommitNotice] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => search(input.trim()), 250)
    return () => clearTimeout(timer)
  }, [input])
  const base = "git/" + props.id + "/"
  const { value, error } = useData<{ current: string; refs: string[] }>(
    base + "branches?v=" + version
  )
  async function commitAll() {
    if (committing || !commitMessage.trim()) return
    setCommitting(true)
    setCommitError("")
    setCommitNotice("")
    try {
      const response = await fetch("/api/work/" + base + "commit", {
        method: "POST",
        headers: { "X-Workbench": "1", "Content-Type": "application/json" },
        body: JSON.stringify({ message: commitMessage }),
      })
      if (!response.ok) throw Error(await response.text())
      const result = (await response.json()) as { sha: string; branch: string }
      setCommitMessage("")
      setCommitNotice(
        "已提交 " + result.sha.slice(0, 8) + " · " + result.branch
      )
      setBranch("")
      typeQuery("")
      search("")
      select("")
      bump((v) => v + 1)
    } catch (e) {
      setCommitError(String(e))
      bump((v) => v + 1)
    } finally {
      setCommitting(false)
    }
  }
  return (
    <div className="body history">
      <nav>
        {props.selector}
        <div className="branchRow">
          <GitBranch size={15} />
          <select
            title="仅浏览历史，不切换工作区"
            value={branch}
            onChange={(e) => {
              setBranch(e.target.value)
              select("")
            }}
          >
            <option value="">HEAD · {value?.current || "当前"}</option>
            {props.target && (
              <option value={props.target}>
                报告提交 · {props.target.slice(0, 8)}
              </option>
            )}
            {value?.refs.map((ref) => (
              <option key={ref} value={ref}>
                {ref
                  .replace("refs/heads/", "")
                  .replace("refs/remotes/", "远程 · ")}
              </option>
            ))}
          </select>
          <button title="刷新" onClick={() => bump((v) => v + 1)}>
            <RefreshCw size={15} />
          </button>
        </div>
        {error}
        <button className={!sha ? "active" : ""} onClick={() => select("")}>
          工作区变更 · {value?.current || "HEAD"}
        </button>
        <small>提交历史</small>
        <input
          type="search"
          className="historySearch"
          aria-label="搜索提交信息、作者或 SHA 前缀"
          placeholder="提交信息、作者或 SHA"
          value={input}
          onChange={(e) => typeQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") typeQuery("")
          }}
        />
        <Log
          key={JSON.stringify([branch, version, query])}
          query={query}
          base={base}
          branch={branch}
          select={select}
          sha={sha}
          {...props}
        />
      </nav>
      <main>
        {!sha && (
          <form
            className="commitForm"
            onSubmit={(e) => {
              e.preventDefault()
              void commitAll()
            }}
          >
            <label htmlFor="commit-message">
              提交全部工作区变更 · {value?.current || "当前分支"}
            </label>
            <div className="commitInputRow">
              <textarea
                id="commit-message"
                placeholder="输入 Commit Message"
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                disabled={committing}
                rows={2}
              />
              <button
                type="submit"
                className="primary"
                disabled={
                  committing || !commitMessage.trim() || !value?.current
                }
              >
                {committing ? "提交中…" : "提交全部"}
              </button>
            </div>
            <small>
              包含已暂存、未暂存和未忽略的新文件，提交到当前本地分支。
            </small>
            {commitError && (
              <p role="alert" className="settingsError">
                {commitError}
              </p>
            )}
            {commitNotice && (
              <p role="status" className="settingsNotice">
                {commitNotice}
              </p>
            )}
          </form>
        )}
        <Detail
          key={sha + version}
          base={base}
          sha={sha}
          select={select}
          {...props}
        />
      </main>
    </div>
  )
}
function Log({
  query,
  base,
  branch,
  select,
  sha,
  reports,
  read,
}: Props & {
  query: string
  base: string
  branch: string
  select: (sha: string) => void
  sha: string
}) {
  const [items, set] = useState<Commit[]>([])
  const [more, hasMore] = useState(true)
  const sentinel = useRef<HTMLButtonElement>(null)
  const [{ skip, ref }, page] = useState({ skip: 0, ref: branch })
  const [error, fail] = useState("")
  useEffect(() => {
    const button = sentinel.current
    if (!button || !more || items.length === skip) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting))
        page({ skip: items.length, ref: query ? branch : items[0].SHA })
    })
    observer.observe(button)
    return () => observer.disconnect()
  }, [items, skip, more, query, branch])
  useEffect(() => {
    const ac = new AbortController()
    load<Page>(
      base +
        "log?" +
        new URLSearchParams({ ref, skip: String(skip), q: query }),
      ac.signal
    )
      .then((d) => {
        if (ac.signal.aborted) return
        set((prev) => prev.concat(d.Items || []))
        hasMore(d.More)
      })
      .catch((e) => {
        if (!ac.signal.aborted) fail(String(e))
      })
    return () => ac.abort()
  }, [base, ref, skip, query])
  return (
    <>
      {items.map((c) => {
        const linked = matches(c, reports)
        return (
          <div className="logRow" key={c.SHA}>
            <button
              className={"item " + (sha === c.SHA ? "active" : "")}
              onClick={() => select(c.SHA)}
            >
              <strong>{c.Subject || "无标题"}</strong>
              <time>
                {c.Author} · {new Date(c.Date).toLocaleDateString()}
              </time>
              <code>
                {c.SHA.slice(0, 8)} {c.Refs}
              </code>
            </button>
            {linked.length > 0 && (
              <button
                title={linked[0].Title}
                onClick={() => read(linked[0].ID)}
              >
                <BookOpen size={15} />
              </button>
            )}
          </div>
        )
      })}
      {error ||
        (!more && !items.length
          ? query
            ? "没有匹配的提交"
            : "暂无提交"
          : more && (
              <button
                ref={sentinel}
                disabled={items.length === skip}
                onClick={() =>
                  page({
                    skip: items.length,
                    ref: query ? branch : items[0].SHA,
                  })
                }
              >
                {items.length === skip ? "加载中…" : "加载更多"}
              </button>
            ))}
    </>
  )
}
function Detail({
  id,
  base,
  sha,
  select,
  reports,
  read,
}: Props & { base: string; sha: string; select: (sha: string) => void }) {
  const [path, pick] = useState("")
  const [source, toggle] = useState(false)
  const [entryDirection, setEntryDirection] = useState<-1 | 1>()
  const activeFileButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeFileButton.current?.scrollIntoView({ block: "nearest" })
  }, [path])
  const { value, error } = useData<{
    info?: Commit
    files?: Entry[]
    Files?: Change[]
  }>(sha ? base + "commit?sha=" + sha : "current/" + id)
  if (!value) return <center>{error || "正在读取变更…"}</center>
  const files: Entry[] = value.files || value.Files || []
  const current = files.find((f) => f.Path === path) || files[0]
  const fileIndex = files.indexOf(current)
  function moveFile(direction: -1 | 1) {
    const adjacent = files[fileIndex + direction]
    if (!adjacent) return
    setEntryDirection(direction)
    pick(adjacent.Path)
    toggle(false)
  }
  const navigation: DiffFileNavigation = {
    enter: entryDirection,
    previous: fileIndex > 0 ? () => moveFile(-1) : undefined,
    next:
      fileIndex >= 0 && fileIndex < files.length - 1
        ? () => moveFile(1)
        : undefined,
  }
  const c = value.info
  return (
    <>
      <header>
        <div>
          <h2 title={c?.Subject}>{c?.Subject || "工作区变更"}</h2>
          <time>
            {c && c.Author + " · " + new Date(c.Date).toLocaleString() + " · "}
            {files.length} 个文件
          </time>
          {c && (
            <div className="commitMeta">
              <button
                title="复制完整 SHA"
                onClick={() =>
                  navigator.clipboard
                    .writeText(sha)
                    .then(() => alert("已复制 SHA"))
                    .catch(() => prompt("复制 SHA", sha))
                }
              >
                {sha.slice(0, 10)} <Copy size={13} />
              </button>
              {c.Parents && (
                <button onClick={() => select(c.Parents.split(" ")[0])}>
                  父提交 {c.Parents.slice(0, 8)}
                </button>
              )}
              {matches(c, reports).map((r) => (
                <button
                  key={r.ID}
                  className="active"
                  title={r.Title}
                  onClick={() => read(r.ID)}
                >
                  报告 #{r.ID}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>
      <div className="panes">
        <aside>
          <small>变更文件</small>
          {files.map((f) => (
            <button
              key={f.Path}
              className={current === f ? "active" : ""}
              ref={current === f ? activeFileButton : undefined}
              onClick={() => {
                setEntryDirection(undefined)
                pick(f.Path)
              }}
            >
              <b>{f.Status}</b>
              {f.Status === "R" ? f.OldPath + " → " : ""}
              {f.Path}
            </button>
          ))}
        </aside>
        {!current ? (
          <center>没有文件变更</center>
        ) : (
          <FileView
            key={current.Path}
            file={value.Files?.find((f) => f.Path === current.Path)}
            url={
              base + "file?" + new URLSearchParams({ sha, path: current.Path })
            }
            source={source}
            toggle={() => toggle(!source)}
            navigation={navigation}
            path={current.Path}
          />
        )}
      </div>
    </>
  )
}
function FileView({
  file,
  url,
  source,
  toggle,
  navigation,
  path,
}: {
  file?: Change
  url: string
  source: boolean
  toggle: () => void
  navigation: DiffFileNavigation
  path: string
}) {
  if (file)
    return (
      <Code
        file={file}
        source={source}
        toggle={toggle}
        loc={empty}
        navigation={navigation}
      />
    )
  return (
    <HistoricalFile
      url={url}
      source={source}
      toggle={toggle}
      navigation={navigation}
      path={path}
    />
  )
}
function HistoricalFile({
  url,
  source,
  toggle,
  navigation,
  path,
}: {
  url: string
  source: boolean
  toggle: () => void
  navigation: DiffFileNavigation
  path: string
}) {
  const { value, error } = useData<Change>(url)
  const file =
    value ??
    (error
      ? { Path: path, Old: "", New: "", Status: "M", Warning: error }
      : undefined)
  return file ? (
    <Code
      file={file}
      source={source}
      toggle={toggle}
      loc={empty}
      navigation={navigation}
    />
  ) : (
    <center>{error || "读取文件中…"}</center>
  )
}
