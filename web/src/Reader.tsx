import { useEffect, useState, useMemo, type ReactNode } from "react"
import Markdown from "react-markdown"
import { useRef, type RefObject } from "react"
import { ArrowUp, ArrowDown } from "lucide-react"
import gfm from "remark-gfm"
import hljs from "highlight.js/lib/common"
import { diffLines } from "diff"
import "highlight.js/styles/github-dark.css"

export type Change = {
  Path: string
  Old: string
  New: string
  Status: string
  Warning: string
}
export type Location = { path: string; start: number; end: number }
function Diagram({ source }: { source: string }) {
  const [svg, set] = useState("")
  useEffect(() => {
    let active = true
    import("mermaid")
      .then(async ({ default: m }) => {
        m.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          suppressErrorRendering: true,
        })
        const result = await m.render("graph" + crypto.randomUUID(), source)
        if (active) set(result.svg)
      })
      .catch(() => {
        if (active) set("error")
      })
    return () => {
      active = false
    }
  }, [source])
  return svg && svg !== "error" ? (
    <img
      alt="流程图"
      src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)}
    />
  ) : (
    <code>{source}</code>
  )
}
export function colored(source: string, lang: string) {
  return hljs.getLanguage(lang) ? (
    <span
      dangerouslySetInnerHTML={{
        __html: hljs.highlight(source, { language: lang }).value,
      }}
    />
  ) : (
    source
  )
}
function label(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(label).join("")
  if (node && typeof node === "object" && "props" in node)
    return label((node.props as { children: ReactNode }).children)
  return String(node ?? "")
}
export function Reader({
  content,
  jump,
  toc,
}: {
  content: string
  jump: (loc: Location) => void
  toc: boolean
}) {
  const [titles, set] = useState<string[]>([])
  const articleRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!toc) return
    const frame = requestAnimationFrame(() =>
      set(
        Array.from(
          articleRef.current?.querySelectorAll("h1,h2,h3") ?? [],
          (h) => h.textContent || ""
        )
      )
    )
    return () => cancelAnimationFrame(frame)
  }, [content, toc])
  return (
    <>
      <article ref={articleRef}>
        <Markdown
          remarkPlugins={[gfm]}
          skipHtml
          components={{
            img: () => null,
            a: ({ href = "", children }) => {
              const m = href.match(
                /^(?:\.\/)?([^:#]+?)(?:#L(\d+)(?:-L?(\d+))?)?$/
              )
              if (!m) return <span>{children}</span>
              return (
                <button
                  className="link"
                  onClick={() => {
                    try {
                      jump({
                        path: decodeURIComponent(m[1]),
                        start: Number(m[2] || 1),
                        end: Number(m[3] || m[2] || 1),
                      })
                    } catch {
                      alert("无法解析文件路径")
                    }
                  }}
                >
                  {children}
                </button>
              )
            },
            code: ({ children, className }) => {
              const lang = className?.replace("language-", "") || ""
              const source = label(children)
              return lang === "mermaid" ? (
                <Diagram source={source} />
              ) : (
                <code>{colored(source, lang)}</code>
              )
            },
          }}
        >
          {content}
        </Markdown>
      </article>
      {toc && titles.length > 0 && (
        <aside>
          <small>本文目录</small>
          {titles.map((t, i) => (
            <button
              key={i}
              onClick={() =>
                articleRef.current
                  ?.querySelectorAll("h1,h2,h3")
                  .item(i)
                  ?.scrollIntoView()
              }
            >
              {t}
            </button>
          ))}
        </aside>
      )}
    </>
  )
}
function DiffNavigation({
  lines,
  starts,
}: {
  lines: RefObject<HTMLDivElement | null>
  starts: number[]
}) {
  const [index, setIndex] = useState(-1)
  function jump(direction: number) {
    const container = lines.current
    if (!container || !starts.length) return
    const next =
      index < 0
        ? direction > 0
          ? 0
          : starts.length - 1
        : (index + direction + starts.length) % starts.length
    const row = container.children[starts[next]]
    container
      .querySelector(".selectedChange")
      ?.classList.remove("selectedChange")
    row.classList.add("selectedChange")
    container.scrollBy(
      0,
      row.getBoundingClientRect().top -
        container.getBoundingClientRect().top -
        60
    )
    setIndex(next)
  }
  return (
    <div className="diffNav">
      <button
        disabled={!starts.length}
        aria-label="上一处变更"
        title="上一处变更"
        onClick={() => jump(-1)}
      >
        <ArrowUp size={16} />
      </button>
      <span aria-live="polite">
        {index + 1} / {starts.length}
      </span>
      <button
        disabled={!starts.length}
        aria-label="下一处变更"
        title="下一处变更"
        onClick={() => jump(1)}
      >
        <ArrowDown size={16} />
      </button>
    </div>
  )
}
export function Code({
  file,
  loc,
  source,
  toggle,
}: {
  file: Change
  loc: Location
  source: boolean
  toggle: () => void
}) {
  const rows = useMemo(() => {
    let a = 1,
      b = 1
    const result: {
      left: number
      right: number
      sign: string
      text: string
    }[] = []
    const chunks = source
      ? [
          {
            value: file.Status === "D" ? file.Old : file.New,
            added: false,
            removed: false,
          },
        ]
      : diffLines(file.Old, file.New, { timeout: 500 })
    if (!chunks) return null
    for (const c of chunks) {
      if (!c.value) continue
      for (const text of c.value.replace(/\n$/, "").split("\n")) {
        result.push({
          left: c.added ? 0 : a++,
          right: c.removed ? 0 : b++,
          sign: c.added ? "+" : c.removed ? "-" : " ",
          text,
        })
      }
    }
    return result
  }, [file, source])
  const lines = useRef<HTMLDivElement>(null)
  const starts = useMemo(
    () =>
      rows?.flatMap((row, i) =>
        row.sign !== " " && (!i || rows[i - 1].sign === " ") ? [i] : []
      ) ?? [],
    [rows]
  )
  useEffect(() => {
    lines.current?.querySelector(".hit")?.scrollIntoView({ block: "center" })
  }, [loc, source])
  const lang = file.Path.split(".").pop() || ""
  return (
    <section className="code">
      <header>
        <strong title={file.Path}>{file.Path}</strong>
        {!source && rows && !file.Warning && (
          <DiffNavigation lines={lines} starts={starts} />
        )}
        <button onClick={toggle}>{source ? "查看 Diff" : "查看源码"}</button>
      </header>
      {file.Warning ||
        (!rows ? (
          "差异过大，请切换源码"
        ) : (
          <div className="lines" ref={lines} key={String(source)}>
            {rows.map((r, i) => (
              <div
                key={i}
                className={
                  (r.sign === "+" ? "add" : r.sign === "-" ? "del" : "") +
                  (loc.path === file.Path &&
                  r.right >= loc.start &&
                  r.right <= loc.end
                    ? " hit"
                    : "")
                }
              >
                <i>{source ? "" : r.left || ""}</i>
                <i>{r.right || ""}</i>
                <span>{r.sign}</span>
                <span>{colored(r.text, lang)}</span>
              </div>
            ))}
          </div>
        ))}
    </section>
  )
}
