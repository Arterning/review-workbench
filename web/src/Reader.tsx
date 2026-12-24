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
export type DiffFileNavigation = {
  previous?: () => void
  next?: () => void
  enter?: -1 | 1
}

function DiffNavigation({
  lines,
  starts,
  files,
}: {
  lines: RefObject<HTMLDivElement | null>
  starts: number[]
  files?: DiffFileNavigation
}) {
  const [index, setIndex] = useState(() =>
    starts.length && files?.enter
      ? files.enter === 1
        ? 0
        : starts.length - 1
      : -1
  )
  const [boundary, setBoundary] = useState<-1 | 0 | 1>(0)
  const selected = Math.min(index, starts.length - 1)

  useEffect(() => {
    const container = lines.current
    const row = container?.children[starts[selected]]
    if (!container || !row) return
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
  }, [lines, starts, selected])

  function jump(direction: -1 | 1) {
    const adjacent = direction === 1 ? files?.next : files?.previous
    if (!starts.length) {
      adjacent?.()
      return
    }
    const next =
      selected < 0
        ? direction === 1
          ? 0
          : starts.length - 1
        : selected + direction
    if (next >= 0 && next < starts.length) {
      setBoundary(0)
      setIndex(next)
      return
    }
    if (!files) {
      setIndex(direction === 1 ? 0 : starts.length - 1)
      return
    }
    if (!adjacent) return
    if (boundary === direction) {
      adjacent()
    } else {
      setBoundary(direction)
    }
  }
  const previousDisabled =
    (!starts.length && !files?.previous) ||
    (!!files && selected === 0 && !files.previous)
  const nextDisabled =
    (!starts.length && !files?.next) ||
    (!!files &&
      starts.length > 0 &&
      selected === starts.length - 1 &&
      !files.next)
  const previousTitle =
    boundary === -1 ? "再按一次，跳转到上一文件" : "上一处变更"
  const nextTitle = boundary === 1 ? "再按一次，跳转到下一文件" : "下一处变更"
  return (
    <div className="diffNav">
      {boundary !== 0 && (
        <span className="diffBoundary" role="status">
          {boundary === 1 ? "再按 ↓ 下一文件" : "再按 ↑ 上一文件"}
        </span>
      )}
      <button
        disabled={previousDisabled}
        aria-label={previousTitle}
        title={previousTitle}
        onClick={() => jump(-1)}
      >
        <ArrowUp size={16} />
      </button>
      <span aria-live="polite">
        {selected + 1} / {starts.length}
      </span>
      <button
        disabled={nextDisabled}
        aria-label={nextTitle}
        title={nextTitle}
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
  navigation,
}: {
  file: Change
  loc: Location
  source: boolean
  toggle: () => void
  navigation?: DiffFileNavigation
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
        {!source && ((rows && !file.Warning) || navigation) && (
          <DiffNavigation
            lines={lines}
            starts={file.Warning ? [] : starts}
            files={navigation}
          />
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
