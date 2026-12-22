import { useEffect, useEffectEvent, useRef, useState } from "react"
import { Plus, X, Send, Square, Bot } from "lucide-react"
import { Reader, type Location } from "./Reader"

export type CodeSelection = {
  path: string
  start: number
  end: number
  selection: string
}
type Session = { ID: number; Title: string }
type Message = { ID: number; Role: string; Content: string; Status: string }
type Context = {
  MessageID: number
  Path: string
  Start: number
  End: number
  Code: string
}
type Conversation = { messages: Message[]; contexts: Context[] }
async function request<T>(url: string, method = "GET"): Promise<T> {
  const res = await fetch(url, { method, headers: { "X-Workbench": "1" } })
  if (!res.ok) throw Error(await res.text())
  return res.json()
}
export function CodeChat({
  id,
  selection,
  clear,
  jump,
  close,
  currentFile,
  explain,
  width,
  resize,
}: {
  id: number
  selection?: CodeSelection
  clear: () => void
  jump: (loc: Location) => void
  close: () => void
  currentFile: string
  explain: number
  width: number
  resize: (width: number) => void
}) {
  const base = "/api/work/chat/" + id + "/sessions"
  const [sessions, setSessions] = useState<Session[]>([])
  const [session, setSession] = useState(0)
  const [messages, setMessages] = useState<Message[]>([])
  const [contexts, setContexts] = useState<Context[]>([])
  const [question, setQuestion] = useState("")
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [activity, setActivity] = useState<string[]>([])
  const [draft, setDraft] = useState("")
  const abort = useRef<AbortController | null>(null)
  const bottom = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    request<Session[]>(base)
      .then((items) => {
        if (active) setSessions(items ?? [])
      })
      .catch((e) => {
        if (active) setError(String(e))
      })
    return () => {
      active = false
      abort.current?.abort()
    }
  }, [base])
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" })
  }, [messages, draft, activity])
  const seenExplain = useRef(0)
  const explainCode = useEffectEvent(() => {
    if (busy || loading) return
    const prompt = "请解释这段代码的作用、实现原理和相关调用流程。"
    setQuestion(prompt)
    void send(prompt)
  })
  useEffect(() => {
    if (explain !== seenExplain.current) {
      const timer = setTimeout(() => {
        seenExplain.current = explain
        explainCode()
      }, 0)
      return () => clearTimeout(timer)
    }
  }, [explain])
  async function loadSession(n: number) {
    setLoading(true)
    setError("")
    try {
      const data = await request<Conversation>(base + "/" + n)
      setSession(n)
      setMessages(data.messages ?? [])
      setContexts(data.contexts ?? [])
      setDraft("")
      setActivity([])
    } catch (e) {
      setError(String(e))
    } finally {
      setLoading(false)
    }
  }
  function newChat() {
    setSession(0)
    setMessages([])
    setContexts([])
    setDraft("")
    setActivity([])
    setError("")
  }
  async function send(prompt = question) {
    const text = prompt.trim()
    if (!text || abort.current || loading) return
    const controller = new AbortController()
    abort.current = controller
    setBusy(true)
    setError("")
    setActivity([])
    setDraft("")
    let current = session
    let persisted = false
    try {
      if (!current) {
        const created = await request<Session>(base, "POST")
        current = created.ID
        setSession(current)
      }
      const res = await fetch(base + "/" + current, {
        method: "POST",
        headers: { "X-Workbench": "1", "Content-Type": "application/json" },
        body: JSON.stringify({
          question: text,
          path: currentFile,
          ...selection,
        }),
        signal: controller.signal,
      })
      if (!res.ok) throw Error(await res.text())
      if (!res.body) throw Error("模型响应为空")
      const reader = res.body.getReader(),
        decoder = new TextDecoder()
      let pending = ""
      for (;;) {
        const { value, done } = await reader.read()
        pending += decoder.decode(value, { stream: !done })
        const lines = pending.split("\n")
        pending = lines.pop() ?? ""
        for (const line of lines) {
          if (!line.trim()) continue
          const event = JSON.parse(line) as { type: string; text: string }
          if (event.type === "start") {
            persisted = true
            setQuestion("")
            clear()
            setMessages((old) => [
              ...old,
              { ID: -1, Role: "user", Content: text, Status: "complete" },
            ])
            if (selection)
              setContexts((old) => [
                ...old,
                {
                  MessageID: -1,
                  Path: selection.path,
                  Start: selection.start,
                  End: selection.end,
                  Code: selection.selection,
                },
              ])
          } else if (event.type === "delta") setDraft((old) => old + event.text)
          else if (event.type === "tool" || event.type === "info")
            setActivity((old) => [...old, event.text])
          else if (event.type === "error") setError(event.text)
        }
        if (done) break
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(String(e))
    } finally {
      if (persisted) {
        try {
          // The server saves partial output on cancellation.
          if (controller.signal.aborted)
            await new Promise((resolve) => setTimeout(resolve, 350))
          const data = await request<Conversation>(base + "/" + current)
          setMessages(data.messages ?? [])
          setContexts(data.contexts ?? [])
          setDraft("")
        } catch (e) {
          setError(String(e))
        }
      }
      try {
        setSessions((await request<Session[]>(base)) ?? [])
      } catch {
        /* Next visit reloads history. */
      }
      abort.current = null
      setBusy(false)
    }
  }
  return (
    <section className="aiPanel" style={{ width }}>
      <div
        className="aiResize"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            resize(Math.max(300, Math.min(700, width - e.movementX)))
        }}
        onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)}
      />
      <header>
        <Bot size={18} />
        <strong>AI 代码助手</strong>
        <button title="新建对话" disabled={busy || loading} onClick={newChat}>
          <Plus size={17} />
        </button>
        <button title="关闭面板" onClick={close}>
          <X size={17} />
        </button>
      </header>
      <select
        aria-label="对话历史"
        value={session}
        disabled={busy || loading}
        onChange={(e) =>
          +e.target.value ? void loadSession(+e.target.value) : newChat()
        }
      >
        <option value={0}>新对话</option>
        {sessions.map((s) => (
          <option key={s.ID} value={s.ID}>
            {s.Title}
          </option>
        ))}
      </select>
      <div className="aiMessages">
        {!messages.length && !draft && (
          <p className="muted">
            选中代码或直接提问，AI 可读取当前仓库中的相关源码。
          </p>
        )}
        {messages.map((m) => (
          <div key={m.ID} className={"aiMessage " + m.Role}>
            <small>{m.Role === "user" ? "你" : "AI"}</small>
            {contexts
              .filter((c) => c.MessageID === m.ID)
              .map((c) => (
                <details key={c.Path}>
                  <summary>
                    {c.Path}:{c.Start}-{c.End}
                  </summary>
                  <pre>{c.Code}</pre>
                </details>
              ))}
            {m.Role === "assistant" ? (
              <Reader content={m.Content} jump={jump} toc={false} />
            ) : (
              <p>{m.Content}</p>
            )}
            {m.Status !== "complete" && (
              <small>
                {m.Status === "stopped"
                  ? "已停止"
                  : m.Status === "generating"
                    ? "生成中断"
                    : "回答未完成"}
              </small>
            )}
          </div>
        ))}
        {activity.length > 0 && (
          <details className="aiActivity">
            <summary>仓库检索 · {activity.length}</summary>
            {activity.map((a, i) => (
              <p key={i}>{a}</p>
            ))}
          </details>
        )}
        {busy && (
          <div className="aiMessage assistant">
            <small>AI · 生成中</small>
            <Reader content={draft || "正在分析…"} jump={jump} toc={false} />
          </div>
        )}
        {error && (
          <p role="alert" className="settingsError">
            {error}
          </p>
        )}
        <div ref={bottom} />
      </div>
      <form
        className="aiCompose"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        {selection && (
          <div className="aiReference">
            <span title={selection.path}>
              {selection.path}:{selection.start}-{selection.end}
            </span>
            <button type="button" onClick={clear} aria-label="移除代码引用">
              <X size={14} />
            </button>
          </div>
        )}
        <textarea
          placeholder="询问代码实现…"
          value={question}
          disabled={busy}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault()
              void send()
            }
          }}
        />
        <div className="aiActions">
          <small>代码会发送到已配置的模型服务</small>
          {busy ? (
            <button
              type="button"
              onClick={() => {
                if (session)
                  void request(base + "/" + session + "/stop", "POST").catch(
                    () => abort.current?.abort()
                  )
                else abort.current?.abort()
              }}
            >
              <Square size={15} />
              停止
            </button>
          ) : (
            <button className="primary" disabled={!question.trim() || loading}>
              <Send size={15} />
              发送
            </button>
          )}
        </div>
      </form>
    </section>
  )
}
