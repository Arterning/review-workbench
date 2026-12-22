import { useEffect, useState, type FormEvent } from "react"
import {
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Eye,
  EyeOff,
  Palette,
  Plug,
} from "lucide-react"
import { useTheme } from "./components/theme-provider"

type ModelSettings = { baseURL: string; model: string; apiKey: string }
type MCPConfig = { url: string; token: string }
const initial: ModelSettings = { baseURL: "", model: "", apiKey: "" }

async function request<T>(path: string, body?: ModelSettings): Promise<T> {
  const response = await fetch("/api/work/" + path, {
    method: body ? "PUT" : "GET",
    headers: { "X-Workbench": "1", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}

export function WorkbenchSettings({ back }: { back: () => void }) {
  const [section, select] = useState("model")
  const [form, update] = useState(initial)
  const [saved, setSaved] = useState(initial)
  const [loaded, ready] = useState(false)
  const [saving, busy] = useState(false)
  const [visible, reveal] = useState(false)
  const [error, fail] = useState("")
  const [notice, notify] = useState("")
  const [config, setConfig] = useState<MCPConfig>()
  const [mcpError, failMCP] = useState("")
  const { theme, setTheme } = useTheme()
  const dirty = JSON.stringify(form) !== JSON.stringify(saved)

  useEffect(() => {
    let active = true
    request<ModelSettings>("model-settings")
      .then((value) => {
        if (active) {
          update(value)
          setSaved(value)
          ready(true)
        }
      })
      .catch((e) => {
        if (active) fail(String(e))
      })
    request<MCPConfig>("config")
      .then((value) => {
        if (active) setConfig(value)
      })
      .catch((e) => {
        if (active) failMCP(String(e))
      })
    return () => {
      active = false
    }
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    busy(true)
    fail("")
    notify("")
    try {
      const value = await request<ModelSettings>("model-settings", form)
      update(value)
      setSaved(value)
      notify("已保存模型配置")
    } catch (e) {
      fail(String(e))
    } finally {
      busy(false)
    }
  }

  function change(key: keyof ModelSettings, value: string) {
    update((old) => ({ ...old, [key]: value }))
    notify("")
  }
  async function testConnection() {
    busy(true)
    fail("")
    notify("")
    try {
      const res = await fetch("/api/work/model-settings/test", {
        method: "POST",
        headers: { "X-Workbench": "1", "Content-Type": "application/json" },
        body: JSON.stringify(form),
      })
      if (!res.ok) throw Error(await res.text())
      const data = (await res.json()) as { tools: boolean }
      notify(
        data.tools ? "连接成功，支持工具调用" : "连接成功，未确认工具调用能力"
      )
    } catch (e) {
      fail(String(e))
    } finally {
      busy(false)
    }
  }

  function leave() {
    if (!saving && (!dirty || confirm("模型配置尚未保存，确定返回工作台？")))
      back()
  }

  function codexConfig(token: string) {
    return `[mcp_servers.review_workbench]\nurl = "${config?.url}"\nhttp_headers = { Authorization = "Bearer ${token}" }`
  }

  return (
    <div className="body settingsPage">
      <nav>
        <button onClick={leave} disabled={saving}>
          <ArrowLeft size={16} />
          返回工作台
        </button>
        <small>设置</small>
        {[
          { id: "model", label: "AI 模型服务", icon: Bot },
          { id: "appearance", label: "外观", icon: Palette },
          { id: "mcp", label: "MCP 服务", icon: Plug },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={section === id ? "active" : ""}
            onClick={() => select(id)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      <main className="settingsContent">
        {section === "model" && (
          <section className="settingsSection">
            <h1>AI 模型服务</h1>
            <p>配置供工作台使用的 OpenAI Compatible API。</p>
            <form onSubmit={save} className="settingsCard">
              <fieldset disabled={!loaded || saving}>
                <label>
                  服务类型
                  <select value="openai" disabled>
                    <option value="openai">OpenAI Compatible</option>
                  </select>
                </label>
                <label>
                  API 基础地址
                  <input
                    type="url"
                    value={form.baseURL}
                    onChange={(e) => change("baseURL", e.target.value)}
                    placeholder="https://api.example.com/v1"
                  />
                </label>
                <p className="fieldHint">
                  填写服务的 Base URL，例如 https://api.openai.com/v1。
                </p>
                <label>
                  模型名称
                  <input
                    value={form.model}
                    onChange={(e) => change("model", e.target.value)}
                    placeholder="gpt-4.1"
                  />
                </label>
                <label>
                  API 密钥
                  <div className="secretInput">
                    <input
                      type={visible ? "text" : "password"}
                      autoComplete="off"
                      value={form.apiKey}
                      onChange={(e) => change("apiKey", e.target.value)}
                      placeholder="输入 API Key（本地无鉴权服务可留空）"
                    />
                    <button
                      type="button"
                      aria-label={visible ? "隐藏密钥" : "显示密钥"}
                      onClick={() => reveal((v) => !v)}
                    >
                      {visible ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </label>
                <p className="fieldHint">
                  配置保存在本地 SQLite 数据库，密钥以明文存储。
                </p>
                <div className="settingsActions">
                  <button
                    type="button"
                    disabled={!form.baseURL || !form.model || saving}
                    onClick={() => void testConnection()}
                  >
                    测试连接
                  </button>
                  <button className="primary" disabled={!dirty || saving}>
                    {saving ? "保存中…" : "保存配置"}
                  </button>
                  <button
                    type="button"
                    disabled={!dirty}
                    onClick={() => {
                      update(saved)
                      notify("")
                      fail("")
                    }}
                  >
                    取消修改
                  </button>
                </div>
              </fieldset>
              {error && (
                <p role="alert" className="settingsError">
                  {error}
                </p>
              )}
              {notice && (
                <p role="status" className="settingsNotice">
                  <Check size={15} />
                  {notice}
                </p>
              )}
            </form>
          </section>
        )}
        {section === "appearance" && (
          <section className="settingsSection">
            <h1>外观</h1>
            <div className="settingsCard">
              <h2>主题</h2>
              <div className="settingsActions">
                {(["light", "dark", "system"] as const).map((t, i) => (
                  <button
                    className={theme === t ? "active" : ""}
                    key={t}
                    onClick={() => setTheme(t)}
                  >
                    {["浅色", "深色", "跟随系统"][i]}
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}
        {section === "mcp" && (
          <section className="settingsSection">
            <h1>MCP 服务</h1>
            <div className="settingsCard">
              <h2>Codex · config.toml</h2>
              {config ? (
                <>
                  <pre>{codexConfig("••••••••")}</pre>
                  <p>
                    复制完整配置并替换 Codex
                    中的同名配置段，重启后即可连接。复制内容包含真实令牌，请妥善保存。
                  </p>
                  <button
                    className="primary"
                    onClick={async () => {
                      const text = codexConfig(config.token)
                      try {
                        await navigator.clipboard.writeText(text)
                        alert("已复制完整 Codex 配置")
                      } catch {
                        prompt("复制完整配置", text)
                      }
                    }}
                  >
                    <Copy size={16} />
                    复制完整 Codex 配置
                  </button>
                </>
              ) : (
                <p>{mcpError || "正在读取 MCP 配置…"}</p>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
