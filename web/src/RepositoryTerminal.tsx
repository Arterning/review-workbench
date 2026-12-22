import { useEffect, useRef, useState } from "react"
import { Terminal } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import { Plus, Terminal as TerminalIcon, X, ChevronDown } from "lucide-react"
import "@xterm/xterm/css/xterm.css"

type Tab = { id: number; title: string }

function TerminalView({
  repo,
  active,
  title,
}: {
  repo: number
  active: boolean
  title: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const terminal = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  useEffect(() => {
    const element = host.current
    if (!element) return
    const controller = new AbortController()
    const term = new Terminal({
      cursorBlink: true,
      disableStdin: true,
      fontFamily: "Consolas, monospace",
      fontSize: 13,
      scrollback: 5000,
      theme: {
        background: "#131822",
        foreground: "#dce3f1",
        cursor: "#a9b1ff",
      },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(element)
    terminal.current = term
    fitRef.current = fit
    const base = "/api/work/terminal/" + repo + "/" + crypto.randomUUID() + "/"
    let ready = false
    let queue = Promise.resolve()
    function control(action: string, body: BodyInit) {
      if (!ready || controller.signal.aborted) return
      queue = queue
        .then(async () => {
          if (controller.signal.aborted) return
          const res = await fetch(base + action, {
            method: "POST",
            headers: {
              "X-Workbench": "1",
              "Content-Type":
                action === "resize"
                  ? "application/json"
                  : "application/octet-stream",
            },
            body,
            signal: controller.signal,
          })
          if (!res.ok) throw Error(await res.text())
        })
        .catch((e) => {
          if (!controller.signal.aborted && ready)
            term.writeln("\r\n[终端请求失败] " + String(e))
        })
    }
    const data = term.onData((value) => control("input", value))
    const binary = term.onBinary((value) =>
      control(
        "input",
        Uint8Array.from(value, (c) => c.charCodeAt(0))
      )
    )
    const resize = term.onResize(({ cols, rows }) =>
      control("resize", JSON.stringify({ cols, rows }))
    )
    const observer = new ResizeObserver(() => {
      if (element.clientWidth > 0 && element.clientHeight > 0) fit.fit()
    })
    observer.observe(element)
    term.attachCustomKeyEventHandler((event) => {
      if (
        event.type === "keydown" &&
        event.ctrlKey &&
        event.code === "Backquote"
      )
        return false
      return true
    })
    async function start() {
      try {
        const res = await fetch(base + "open", {
          method: "POST",
          headers: { "X-Workbench": "1" },
          signal: controller.signal,
        })
        if (!res.ok) throw Error(await res.text())
        if (!res.body) throw Error("终端输出流不可用")
        ready = true
        term.options.disableStdin = false
        if (element!.clientWidth > 0 && element!.clientHeight > 0) fit.fit()
        control("resize", JSON.stringify({ cols: term.cols, rows: term.rows }))
        const reader = res.body.getReader()
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          if (value && !controller.signal.aborted)
            await new Promise<void>((resolve) => term.write(value, resolve))
        }
        if (!controller.signal.aborted) term.writeln("\r\n[终端已退出]")
      } catch (e) {
        if (!controller.signal.aborted)
          term.writeln("\r\n[终端启动或连接失败] " + String(e))
      } finally {
        ready = false
        if (!controller.signal.aborted) term.options.disableStdin = true
      }
    }
    void start()
    return () => {
      controller.abort()
      ready = false
      observer.disconnect()
      data.dispose()
      binary.dispose()
      resize.dispose()
      term.dispose()
      terminal.current = null
      fitRef.current = null
    }
  }, [repo])
  useEffect(() => {
    if (!active) return
    const frame = requestAnimationFrame(() => {
      if (host.current?.clientWidth && host.current.clientHeight) {
        fitRef.current?.fit()
        terminal.current?.focus()
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [active])
  return (
    <div
      className="terminalView"
      hidden={!active}
      aria-label={title}
      ref={host}
    />
  )
}

export function RepositoryTerminal({
  repo,
  visible,
  close,
  newRequest,
}: {
  repo: number
  visible: boolean
  close: () => void
  newRequest: number
}) {
  const [tabs, setTabs] = useState<Tab[]>([{ id: 1, title: "终端 1" }])
  const [active, select] = useState(1)
  const next = useRef(2)
  const [height, setHeight] = useState(245)
  const lastRequest = useRef(newRequest)
  useEffect(() => {
    if (newRequest === lastRequest.current) return
    lastRequest.current = newRequest
    const timer = setTimeout(() => {
      const id = next.current++
      setTabs((old) =>
        old.length >= 16 ? old : [...old, { id, title: "终端 " + id }]
      )
      if (tabs.length < 16) select(id)
    }, 0)
    return () => clearTimeout(timer)
  }, [newRequest, tabs.length])
  function add() {
    const id = next.current++
    setTabs((old) => [...old, { id, title: "终端 " + id }])
    select(id)
  }
  function remove(id: number) {
    const remaining = tabs.filter((tab) => tab.id !== id)
    setTabs(remaining)
    if (active === id) select(remaining.at(-1)?.id ?? 0)
    if (!remaining.length) close()
  }
  return (
    <section className="terminalPanel" hidden={!visible} style={{ height }}>
      <div
        className="terminalResize"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            setHeight((h) =>
              Math.max(
                150,
                Math.min(window.innerHeight * 0.65, h - e.movementY)
              )
            )
        }}
        onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)}
      />
      <header className="terminalHeader">
        <div className="terminalTabs" role="tablist" aria-label="终端标签页">
          {tabs.map((tab) => (
            <div
              className={"terminalTab " + (active === tab.id ? "active" : "")}
              key={tab.id}
            >
              <button
                role="tab"
                aria-selected={active === tab.id}
                onClick={() => select(tab.id)}
              >
                <TerminalIcon size={14} />
                {tab.title}
              </button>
              <button
                aria-label={"关闭 " + tab.title}
                title="关闭终端"
                onClick={() => remove(tab.id)}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
        <button
          title="新建终端"
          aria-label="新建终端"
          disabled={tabs.length >= 16}
          onClick={add}
        >
          <Plus size={17} />
        </button>
        <button title="隐藏终端 (Ctrl+`)" aria-label="隐藏终端" onClick={close}>
          <ChevronDown size={18} />
        </button>
      </header>
      {tabs.length === 0 && <button onClick={add}>新建终端</button>}
      {tabs.map((tab) => (
        <TerminalView
          key={tab.id}
          repo={repo}
          active={visible && active === tab.id}
          title={tab.title}
        />
      ))}
    </section>
  )
}
