import { useState, useEffect } from "react"
import {
  BookOpen,
  GitBranch,
  Settings,
  Plus,
  RefreshCw,
  Trash2,
  PanelsTopLeft,
} from "lucide-react"
import { Reader, Code, type Location, type Change } from "./Reader"
import { useTheme } from "./components/theme-provider"
import "./work.css"
import { History } from "./History"
type Repo = { ID: number; Path: string }
type Report = {
  ID: number
  RepositoryID: number
  Title: string
  Content: string
  Agent: string
  Branch: string
  CreatedAt: string
  Files: Change[]
  Base: string
  Head: string
}
type Index = { repos: Repo[]; reviews: Report[] }
async function api<T>(
  path: string,
  method = "GET",
  body?: unknown
): Promise<T> {
  const res = await fetch("/api/work/" + path, {
    method,
    headers: { "X-Workbench": "1", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw Error(await res.text())
  return res.json()
}
const empty = { path: "", start: 0, end: 0 }
function codexConfig(url: string, token: string) {
  return `[mcp_servers.review_workbench]
url = "${url}"
http_headers = { Authorization = "Bearer ${token}" }`
}

export default function App() {
  const [git, setGit] = useState(false)
  const [target, setTarget] = useState<string>()
  const [navigation, navigate] = useState(0)
  const [data, set] = useState<Index>({ repos: [], reviews: [] })
  const [repoID, select] = useState(0)
  const [review, open] = useState(0)
  const [mode, view] = useState(2)
  const [doc, show] = useState<Report>()
  const [loc, focus] = useState<Location>(empty)
  const [source, toggle] = useState(false)
  const [error, fail] = useState("")
  const [refresh, reload] = useState(0)
  const [config, settings] = useState<{ url: string; token: string }>()
  const { theme, setTheme } = useTheme()
  const repo = data.repos.find((r) => r.ID === repoID) || data.repos[0]
  const id = repo?.ID
  const reports = data.reviews.filter((r) => r.RepositoryID === id)
  const file = doc?.Files.find((f) => f.Path === loc.path) || doc?.Files[0]
  useEffect(() => {
    let active = true
    const load = () =>
      api<Index>("index")
        .then((d) => {
          if (active) set(d)
        })
        .catch((e) => {
          if (active) fail(String(e))
        })
    void load()
    const t = setInterval(load, 4000)
    return () => {
      active = false
      clearInterval(t)
    }
  }, [refresh])
  useEffect(() => {
    if (!id) return
    let active = true
    api<Report>(review ? "reviews/" + review : "current/" + id)
      .then((d) => {
        if (active) show(d)
      })
      .catch((e) => {
        if (active) fail(String(e))
      })
    return () => {
      active = false
    }
  }, [id, review, refresh])
  function choose(n: number, r = id) {
    if (r !== id) setTarget(git ? "" : undefined)
    select(r || 0)
    open(n)
    view(n ? 0 : 2)
    focus(empty)
    toggle(false)
    fail("")
    show(undefined)
    reload((x) => x + 1)
  }
  async function add() {
    const Path = prompt("输入本地 Git 仓库的绝对路径")?.trim()
    if (!Path) return
    try {
      const r = await api<Repo>("repos", "POST", { Path })
      choose(0, r.ID)
    } catch (e) {
      alert(String(e))
    }
  }
  function jump(l: Location) {
    if (!doc?.Files.some((f) => f.Path === l.path)) {
      alert("此文件未包含在变更快照中")
      return
    }
    focus(l)
    view(1)
    toggle(true)
  }
  return (
    <div className="work">
      <header>
        <PanelsTopLeft color="#7686ff" />
        <b>Review Workbench</b>
        <button className={!git ? "active" : ""} onClick={() => setGit(false)}>
          Review
        </button>
        <button
          disabled={!repo}
          className={git ? "active" : ""}
          onClick={() => {
            setTarget((t) => t ?? "")
            setGit(true)
          }}
        >
          Git
        </button>
        <span className="muted">{repo?.Path}</span>
        <button
          onClick={() =>
            api<{ url: string; token: string }>("config")
              .then(settings)
              .catch((e) => alert(e))
          }
        >
          <Settings size={16} /> MCP 与主题
        </button>
      </header>
      {id && target !== undefined && (
        <div className="historyWrap" hidden={!git}>
          <History
            key={id + ":" + navigation}
            id={id}
            reports={reports}
            target={target}
            read={(n) => {
              setGit(false)
              choose(n)
            }}
            selector={
              <select
                aria-label="本地仓库"
                value={id}
                onChange={(e) => choose(0, +e.target.value)}
              >
                {data.repos.map((r) => (
                  <option key={r.ID} value={r.ID}>
                    {r.Path.split("/").pop()} · {r.ID}
                  </option>
                ))}
              </select>
            }
          />
        </div>
      )}
      <div className="body" hidden={git}>
        <nav>
          <button className="primary" onClick={add}>
            <Plus size={16} />
            添加仓库
          </button>
          {repo && (
            <>
              <small>本地仓库</small>
              <select value={id} onChange={(e) => choose(0, +e.target.value)}>
                {data.repos.map((r) => (
                  <option key={r.ID} value={r.ID}>
                    {r.Path.split("/").pop()} · {r.ID}
                  </option>
                ))}
              </select>
              <button
                className={!review ? "active" : ""}
                onClick={() => choose(0)}
              >
                <GitBranch size={16} />
                当前变更
              </button>
              <small>审查报告 · {reports.length}</small>
              {reports.map((r) => (
                <button
                  key={r.ID}
                  className={"item " + (review === r.ID ? "active" : "")}
                  onClick={() => choose(r.ID)}
                >
                  {r.Title}
                  <time>
                    {new Date(r.CreatedAt).toLocaleString()} ·{" "}
                    {r.Agent || "Agent"}
                  </time>
                </button>
              ))}
              {!reports.length && <p>通过 MCP 提交的报告会显示在这里。</p>}
            </>
          )}
        </nav>
        <main>
          {error ? (
            <p>
              {error} <button onClick={() => choose(review)}>重试</button>
            </p>
          ) : !repo ? (
            <center>
              <BookOpen size={44} />
              <h2>从一个本地仓库开始</h2>
              <p>查看 Git 变更，或连接 Codex 接收代码解读报告。</p>
              <button className="primary" onClick={add}>
                添加 Git 仓库
              </button>
            </center>
          ) : !doc ? (
            <center>正在读取…</center>
          ) : (
            <>
              <header>
                <div>
                  <h2>{doc.Title || "当前变更"}</h2>
                  <time>
                    {doc.Branch || "HEAD"} · {doc.Files.length} 个文件 ·{" "}
                    {doc.Base.slice(0, 8)}{" "}
                    {review
                      ? " · 提交时快照 " +
                        (doc.Head.slice(0, 8) || "（未核验工作区版本）")
                      : " → 工作区"}
                  </time>
                </div>
                {doc.Head && (
                  <button
                    title="查看目标提交"
                    onClick={() => {
                      setTarget(doc.Head)
                      navigate((n) => n + 1)
                      setGit(true)
                    }}
                  >
                    <GitBranch size={14} />
                    {doc.Head.slice(0, 8)}
                  </button>
                )}
                {review ? (
                  <>
                    {["报告", "报告 + 代码", "Git Diff"].map((m, i) => (
                      <button
                        key={m}
                        className={mode === i ? "active" : ""}
                        onClick={() => {
                          view(i)
                          toggle(i === 1)
                        }}
                      >
                        {m}
                      </button>
                    ))}
                    <button
                      title="删除报告"
                      onClick={async () => {
                        if (confirm("删除报告及快照？"))
                          try {
                            await api("reviews/" + review, "DELETE")
                            choose(0)
                          } catch (e) {
                            alert(e)
                          }
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </>
                ) : (
                  <button onClick={() => choose(0)}>
                    <RefreshCw size={15} />
                    刷新
                  </button>
                )}
              </header>
              <div className="panes" key={doc.ID}>
                {mode !== 2 && (
                  <Reader content={doc.Content} jump={jump} toc={mode === 0} />
                )}
                {mode === 2 && (
                  <aside>
                    <small>变更文件</small>
                    {doc.Files.map((f) => (
                      <button
                        key={f.Path}
                        className={f === file ? "active" : ""}
                        onClick={() => focus({ ...empty, path: f.Path })}
                      >
                        <b>{f.Status}</b>
                        {f.Path}
                      </button>
                    ))}
                  </aside>
                )}
                {mode !== 0 &&
                  (file ? (
                    <Code
                      key={file.Path}
                      file={file}
                      loc={loc}
                      source={source}
                      toggle={() => toggle(!source)}
                    />
                  ) : (
                    <center>没有文件变更</center>
                  ))}
              </div>
            </>
          )}
        </main>
      </div>
      {config && (
        <dialog open>
          <header>
            <b>工作台设置</b>
            <button onClick={() => settings(undefined)}>关闭</button>
          </header>
          <small>外观</small>
          {(["light", "dark", "system"] as const).map((t, i) => (
            <button
              key={t}
              className={theme === t ? "active" : ""}
              onClick={() => setTheme(t)}
            >
              {["浅色", "深色", "跟随系统"][i]}
            </button>
          ))}
          <small>Codex · config.toml</small>
          <pre>{codexConfig(config.url, "••••••••")}</pre>
          <p>
            令牌首次启动时自动生成并保存。复制完整配置，替换同名配置段后重启
            Codex。
          </p>
          <p>复制内容包含明文令牌，请勿分享。后续启动无需重新配置。</p>
          <button
            className="primary"
            onClick={async () => {
              const text = codexConfig(config.url, config.token)
              try {
                await navigator.clipboard.writeText(text)
                alert("已复制完整 Codex 配置")
              } catch {
                prompt("请手动复制完整配置（包含令牌）", text)
              }
            }}
          >
            复制完整 Codex 配置
          </button>
        </dialog>
      )}
    </div>
  )
}
