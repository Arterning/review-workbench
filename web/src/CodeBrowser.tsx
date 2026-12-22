import { useEffect, useMemo, useState, useRef, type ReactNode } from "react"
import { ChevronRight, File, Folder, FolderOpen, RefreshCw } from "lucide-react"
import { colored, type Location } from "./Reader"
import { CodeChat, type CodeSelection } from "./CodeChat"
import { RepositoryTerminal } from "./RepositoryTerminal"
import { Terminal as TerminalIcon } from "lucide-react"
import { Bot } from "lucide-react"

type Node = { name: string; path: string; children?: Map<string, Node> }

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { headers: { "X-Workbench": "1" }, signal })
  if (!response.ok) throw Error(await response.text())
  return response.json()
}

function Tree({
  nodes,
  depth,
  expanded,
  selected,
  select,
  toggle,
}: {
  nodes: Map<string, Node>
  depth: number
  expanded: Set<string>
  selected: string
  select: (path: string) => void
  toggle: (path: string) => void
}) {
  const ordered = [...nodes.values()].sort(
    (a, b) =>
      Number(!!b.children) - Number(!!a.children) ||
      a.name.localeCompare(b.name)
  )
  return (
    <>
      {ordered.map((node) => {
        const open = expanded.has(node.path)
        return (
          <div key={node.path}>
            <button
              title={node.path}
              style={{ paddingLeft: 8 + depth * 14 }}
              className={"treeItem " + (selected === node.path ? "active" : "")}
              onClick={() =>
                node.children ? toggle(node.path) : select(node.path)
              }
              aria-expanded={node.children ? open : undefined}
            >
              {node.children ? (
                <>
                  <ChevronRight
                    size={13}
                    className={open ? "treeExpanded" : ""}
                  />
                  {open ? <FolderOpen size={16} /> : <Folder size={16} />}
                </>
              ) : (
                <File size={16} />
              )}
              <span>{node.name}</span>
            </button>
            {node.children && open && (
              <Tree
                nodes={node.children}
                depth={depth + 1}
                expanded={expanded}
                selected={selected}
                select={select}
                toggle={toggle}
              />
            )}
          </div>
        )
      })}
    </>
  )
}

export function CodeBrowser({
  id,
  selector,
  visible,
}: {
  id: number
  selector: ReactNode
  visible: boolean
}) {
  const [terminalVisible, showTerminal] = useState(false)
  const [terminalMounted, mountTerminal] = useState(false)
  const [newTerminal, requestTerminal] = useState(0)
  useEffect(() => {
    if (!visible) return
    function shortcut(e: KeyboardEvent) {
      if (!e.ctrlKey || e.altKey || e.code !== "Backquote" || e.repeat) return
      e.preventDefault()
      e.stopPropagation()
      if (e.shiftKey) {
        if (terminalMounted) requestTerminal((n) => n + 1)
        mountTerminal(true)
        showTerminal(true)
      } else {
        mountTerminal(true)
        showTerminal((open) => !open)
      }
    }
    window.addEventListener("keydown", shortcut, true)
    return () => window.removeEventListener("keydown", shortcut, true)
  }, [visible, terminalMounted])
  const [version, bump] = useState(0)
  const [paths, setPaths] = useState<string[]>()
  const [treeError, failTree] = useState("")
  const [selected, select] = useState("")
  const [expanded, setExpanded] = useState(new Set<string>())
  const [chatOpen, openChat] = useState(false)
  const [chatMounted, mountChat] = useState(false)
  const [selection, setSelection] = useState<CodeSelection>()
  const [quote, setQuote] = useState<CodeSelection>()
  const [explain, setExplain] = useState(0)
  const [width, resize] = useState(380)
  const [location, setLocation] = useState<Location>()
  const sourceRef = useRef<HTMLDivElement>(null)
  const [result, setResult] = useState<{
    path: string
    version: number
    content?: string
    error?: string
  }>()
  const base = "/api/work/code/" + id + "/"
  useEffect(() => {
    const controller = new AbortController()
    read<string[]>(base + "tree", controller.signal)
      .then((value) => {
        setPaths(value)
        failTree("")
      })
      .catch((e) => {
        if (!controller.signal.aborted) failTree(String(e))
      })
    return () => controller.abort()
  }, [base, version])
  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    read<{ New: string }>(
      base + "file?" + new URLSearchParams({ path: selected }),
      controller.signal
    )
      .then((value) =>
        setResult({ path: selected, version, content: value.New })
      )
      .catch((e) => {
        if (!controller.signal.aborted)
          setResult({ path: selected, version, error: String(e) })
      })
    return () => controller.abort()
  }, [base, selected, version])
  const nodes = useMemo(() => {
    const root = new Map<string, Node>()
    for (const path of paths ?? []) {
      const parts = path.split("/")
      let level = root
      parts.forEach((name, i) => {
        const key = parts.slice(0, i + 1).join("/")
        let node = level.get(name)
        if (!node) {
          node = {
            name,
            path: key,
            children: i < parts.length - 1 ? new Map() : undefined,
          }
          level.set(name, node)
        }
        if (node.children) level = node.children
      })
    }
    return root
  }, [paths])
  const active =
    result?.path === selected && result.version === version ? result : undefined
  const lines = useMemo(() => active?.content?.split("\n"), [active])
  useEffect(() => {
    const source = sourceRef.current
    if (location?.path === selected && active?.content !== undefined) {
      source
        ?.querySelector('[data-line="' + location.start + '"]')
        ?.scrollIntoView({ block: "center" })
    }
  }, [location, selected, active])
  function capture() {
    const range = window.getSelection()
    const source = sourceRef.current
    if (!range || range.isCollapsed || !range.rangeCount || !source) {
      setSelection(undefined)
      return
    }
    const lineOf = (node: globalThis.Node | null) => {
      const element = node instanceof Element ? node : node?.parentElement
      const line = element?.closest("[data-line]")
      return line && source.contains(line)
        ? Number(line.getAttribute("data-line"))
        : 0
    }
    const a = lineOf(range.anchorNode),
      b = lineOf(range.focusNode)
    if (!a || !b || !range.toString().trim()) {
      setSelection(undefined)
      return
    }
    const start = Math.min(a, b),
      end = Math.max(a, b)
    setSelection({
      path: selected,
      start,
      end,
      selection: lines?.slice(start - 1, end).join("\n") ?? "",
    })
  }
  function ask(explanation = false) {
    if (selection) setQuote(selection)
    mountChat(true)
    openChat(true)
    if (explanation) setExplain((n) => n + 1)
    setSelection(undefined)
    window.getSelection()?.removeAllRanges()
  }
  function jump(loc: Location) {
    if (!paths?.includes(loc.path)) {
      alert("仓库中找不到该文件")
      return
    }
    setExpanded((old) => {
      const next = new Set(old)
      const parts = loc.path.split("/")
      for (let i = 1; i < parts.length; i++)
        next.add(parts.slice(0, i).join("/"))
      return next
    })
    select(loc.path)
    setLocation(loc)
    setSelection(undefined)
  }
  return (
    <div className="codeWorkspace">
      <div className="body codeBrowser">
        <nav>
          {selector}
          <div className="treeHeader">
            <small>文件树</small>
            <button title="刷新文件树及源码" onClick={() => bump((v) => v + 1)}>
              <RefreshCw size={15} />
            </button>
          </div>
          {treeError ||
            (!paths ? (
              "正在读取…"
            ) : !paths.length ? (
              "暂无文件"
            ) : (
              <Tree
                nodes={nodes}
                depth={0}
                selected={selected}
                expanded={expanded}
                select={(path) => {
                  select(path)
                  setSelection(undefined)
                  setLocation(undefined)
                }}
                toggle={(path) =>
                  setExpanded((old) => {
                    const next = new Set(old)
                    if (next.has(path)) next.delete(path)
                    else next.add(path)
                    return next
                  })
                }
              />
            ))}
        </nav>
        <section className="code">
          <header>
            <strong title={selected}>{selected || "源码查看"}</strong>
            <span className="readOnly">只读</span>
            <button
              className={terminalVisible ? "active" : ""}
              title="终端 (Ctrl+`)"
              onClick={() => {
                mountTerminal(true)
                showTerminal((v) => !v)
              }}
            >
              <TerminalIcon size={17} />
              <span>终端</span>
            </button>
            <button
              title="AI 代码助手"
              onClick={() => (chatOpen ? openChat(false) : ask())}
            >
              <Bot size={17} />
              <span>AI</span>
            </button>
          </header>
          {selection?.path === selected && (
            <div className="selectionToolbar">
              <small>
                {selection.start}-{selection.end} 行
              </small>
              <button onClick={() => ask()}>向 AI 提问</button>
              <button onClick={() => ask(true)}>解释代码</button>
              <button
                onClick={() =>
                  navigator.clipboard.writeText(selection.selection)
                }
              >
                复制
              </button>
            </div>
          )}
          {!selected ? (
            <center>选择文件查看源码</center>
          ) : !active ? (
            <center>正在读取文件…</center>
          ) : active.error ? (
            <center>{active.error}</center>
          ) : (
            <div
              className="sourceLines"
              ref={sourceRef}
              key={selected + version}
              onMouseUp={capture}
              onKeyUp={capture}
            >
              {lines?.map((line, i) => (
                <div
                  key={i}
                  data-line={i + 1}
                  className={
                    location?.path === selected &&
                    i + 1 >= location.start &&
                    i + 1 <= location.end
                      ? "sourceHit"
                      : ""
                  }
                >
                  <i>{i + 1}</i>
                  <span>{colored(line, selected.split(".").pop() || "")}</span>
                </div>
              ))}
            </div>
          )}
        </section>
        {chatMounted && (
          <div className="aiWrap" hidden={!chatOpen}>
            <CodeChat
              id={id}
              currentFile={active?.content !== undefined ? selected : ""}
              selection={quote}
              clear={() => setQuote(undefined)}
              close={() => openChat(false)}
              jump={jump}
              explain={explain}
              width={width}
              resize={resize}
            />
          </div>
        )}
      </div>
      {terminalMounted && (
        <RepositoryTerminal
          repo={id}
          visible={terminalVisible && visible}
          newRequest={newTerminal}
          close={() => showTerminal(false)}
        />
      )}
    </div>
  )
}
