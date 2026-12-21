import { useCallback, useEffect, useState } from "react"
import type { ReactNode } from "react"
import { Activity, ArrowRight, Check, Database, LoaderCircle, RefreshCw, Settings2, Waypoints } from "lucide-react"
import { Link } from "react-router"
import { Button } from "@/components/ui/button"
import { api, type Health } from "@/lib/api"

export function HomePage() {
  const [health, setHealth] = useState<Health | null>(null)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      setHealth(await api<Health>("/api/health"))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法连接 Go 服务")
      setHealth(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(refresh, 0)
    return () => window.clearTimeout(timer)
  }, [refresh])

  return (
    <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8">
      <section className="overflow-hidden rounded-3xl border border-border bg-card">
        <div className="grid gap-8 p-7 sm:p-10 lg:grid-cols-[1.25fr_.75fr] lg:items-center">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.17em] text-primary">通用应用骨架</p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">一套 HTTP API，运行在桌面与浏览器</h1>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-muted-foreground">
              Go 负责 API、数据持久化和应用生命周期；React 页面通过 HTTP 与 Go 通信。Wails 桌面入口和独立 Web 服务共享同一套应用层。
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link to="/settings" className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition hover:opacity-90">
                打开系统设置<ArrowRight size={15} />
              </Link>
              <Button variant="outline" onClick={() => void refresh()} disabled={loading} className="h-10 gap-2 rounded-xl">
                {loading ? <LoaderCircle className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                检查服务
              </Button>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-background p-5">
            <div className="flex items-center gap-3">
              <div className={`grid size-10 place-items-center rounded-xl ${health ? "bg-emerald-500/10 text-emerald-600" : error ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"}`}>
                {health ? <Check size={19} /> : <Activity size={19} />}
              </div>
              <div>
                <p className="text-sm font-semibold">HTTP 服务状态</p>
                <p className="text-xs text-muted-foreground">{loading ? "正在连接…" : health ? "运行正常" : error ? "连接失败" : "等待检查"}</p>
              </div>
            </div>
            {health && <div className="mt-5 space-y-3 border-t border-border pt-4"><HealthRow label="服务" value={health.name} /><HealthRow label="数据库" value={health.database} /><HealthRow label="状态" value={health.status} /></div>}
            {error && <p role="alert" className="mt-4 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}。请先启动 Go 服务。</p>}
          </div>
        </div>
      </section>

      <section className="mt-7">
        <div className="mb-4"><h2 className="text-lg font-semibold">骨架包含的通用能力</h2><p className="mt-1 text-sm text-muted-foreground">保留启动、通信和数据层示例，不预置具体产品逻辑。</p></div>
        <div className="grid gap-4 md:grid-cols-3">
          <Feature icon={<Waypoints size={18} />} title="HTTP 应用层" text="桌面、浏览器和单独部署的前端都调用相同 API。" />
          <Feature icon={<Database size={18} />} title="GORM + SQLite" text="纯 Go SQLite 驱动，无需 CGO；启动时自动迁移系统配置表。" />
          <Feature icon={<Settings2 size={18} />} title="可运行的设置页" text="配置项通过 API 保存到本地数据库，可用于验证完整数据流。" />
        </div>
      </section>
    </main>
  )
}

function HealthRow({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between gap-4 text-xs"><span className="text-muted-foreground">{label}</span><span className="font-medium">{value}</span></div>
}

function Feature({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return <article className="rounded-2xl border border-border bg-card p-5"><div className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">{icon}</div><h3 className="mt-4 text-sm font-semibold">{title}</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">{text}</p></article>
}
