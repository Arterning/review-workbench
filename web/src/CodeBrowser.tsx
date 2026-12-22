import { useEffect, useMemo, useState, type ReactNode } from "react"
import { ChevronRight, File, Folder, FolderOpen, RefreshCw } from "lucide-react"
import { colored } from "./Reader"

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
}: {
  id: number
  selector: ReactNode
}) {
  const [version, bump] = useState(0)
  const [paths, setPaths] = useState<string[]>()
  const [treeError, failTree] = useState("")
  const [selected, select] = useState("")
  const [expanded, setExpanded] = useState(new Set<string>())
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
  return (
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
              select={select}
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
        </header>
        {!selected ? (
          <center>选择文件查看源码</center>
        ) : !active ? (
          <center>正在读取文件…</center>
        ) : active.error ? (
          <center>{active.error}</center>
        ) : (
          <div className="sourceLines" key={selected + version}>
            {lines?.map((line, i) => (
              <div key={i}>
                <i>{i + 1}</i>
                <span>{colored(line, selected.split(".").pop() || "")}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
