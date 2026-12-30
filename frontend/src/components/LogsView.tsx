import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CalendarDays, Check, ChevronDown, ExternalLink, RefreshCw, X,
} from 'lucide-react'
import {
  Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { api } from '../api'
import type { CostRow, CostsResponse } from '../types'

type Tab = 'generations' | 'accounts' | 'posts'
type RangeKey = 'preset' | 'calendar' | 'custom'

interface Sel {
  kind: RangeKey
  id: string // preset key | calendar key | 'custom'
  label: string
  ms?: number // presets
}

const PRESETS: { id: string; label: string; ms: number }[] = [
  { id: '15m', label: 'Past 15 Minutes', ms: 15 * 60e3 },
  { id: '30m', label: 'Past 30 Minutes', ms: 30 * 60e3 },
  { id: '1h', label: 'Past 1 Hour', ms: 3600e3 },
  { id: '3h', label: 'Past 3 Hours', ms: 3 * 3600e3 },
  { id: '1d', label: 'Past 24 Hours', ms: 24 * 3600e3 },
  { id: '2d', label: 'Past 48 Hours', ms: 48 * 3600e3 },
  { id: '1w', label: 'Past 1 Week', ms: 7 * 86400e3 },
  { id: '1mo', label: 'Past 1 Month', ms: 30 * 86400e3 },
  { id: '1y', label: 'Past 1 Year', ms: 365 * 86400e3 },
]

const CALENDAR: { id: string; label: string }[][] = [
  [{ id: 'today', label: 'Today' }, { id: 'yesterday', label: 'Yesterday' }],
  [{ id: 'thisWeek', label: 'This Week' }, { id: 'prevWeek', label: 'Prev Week' }],
  [{ id: 'thisMonth', label: 'This Month' }, { id: 'prevMonth', label: 'Prev Month' }],
  [{ id: 'thisYear', label: 'This Year' }, { id: 'prevYear', label: 'Prev Year' }],
]

const OP_LABEL: Record<string, string> = {
  'scrape-profile': 'Análisis de canal',
  'refresh-posts': 'Refresh videos',
  'saved-posts-refresh': 'Refresh guardados',
  comments: 'Comentarios',
  transcribe: 'Transcripción',
}

const PROVIDER_LABEL: Record<string, string> = { apify: 'Apify', openai: 'OpenAI' }

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

function resolveRange(sel: Sel, customFrom: string, customTo: string) {
  const now = new Date()
  if (sel.kind === 'preset' && sel.ms) {
    return { from: new Date(now.getTime() - sel.ms).toISOString(), to: null }
  }
  if (sel.kind === 'custom') {
    return {
      from: customFrom ? new Date(`${customFrom}T00:00:00`).toISOString() : null,
      to: customTo ? new Date(`${customTo}T23:59:59.999`).toISOString() : null,
    }
  }
  const today = dayStart(now)
  switch (sel.id) {
    case 'today':
      return { from: today.toISOString(), to: null }
    case 'yesterday':
      return {
        from: new Date(today.getTime() - 86400e3).toISOString(),
        to: today.toISOString(),
      }
    case 'thisWeek': {
      const mon = new Date(today.getTime() - ((today.getDay() + 6) % 7) * 86400e3)
      return { from: mon.toISOString(), to: null }
    }
    case 'prevWeek': {
      const mon = new Date(today.getTime() - ((today.getDay() + 6) % 7) * 86400e3)
      return {
        from: new Date(mon.getTime() - 7 * 86400e3).toISOString(),
        to: mon.toISOString(),
      }
    }
    case 'thisMonth':
      return { from: new Date(today.getFullYear(), today.getMonth(), 1).toISOString(), to: null }
    case 'prevMonth':
      return {
        from: new Date(today.getFullYear(), today.getMonth() - 1, 1).toISOString(),
        to: new Date(today.getFullYear(), today.getMonth(), 1).toISOString(),
      }
    case 'prevYear':
      return {
        from: new Date(today.getFullYear() - 1, 0, 1).toISOString(),
        to: new Date(today.getFullYear(), 0, 1).toISOString(),
      }
    default: // thisYear
      return { from: new Date(today.getFullYear(), 0, 1).toISOString(), to: null }
  }
}

const fmtUsd = (n: number | null) =>
  n == null ? '—' : `$${n < 0.01 ? n.toFixed(6) : n.toFixed(4)}`

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })

const contextOf = (r: CostRow) => {
  const u = r.profile_username || r.post_profile
  if (u) return `@${u}`
  if (r.short_code) return r.short_code
  if (r.operation === 'saved-posts-refresh') return 'guardados'
  return '—'
}

export default function LogsView({
  onOpenPost,
  onClose,
}: {
  onOpenPost?: (postId: string) => void
  onClose: () => void
}) {
  const [sel, setSel] = useState<Sel>({ kind: 'preset', id: '1y', label: 'Past 1 Year', ms: 365 * 86400e3 })
  const [live, setLive] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [provider, setProvider] = useState('')
  const [scope, setScope] = useState('all')
  const [tab, setTab] = useState<Tab>('generations')
  const [data, setData] = useState<CostsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const range = useMemo(
    () => resolveRange(sel, customFrom, customTo),
    [sel, customFrom, customTo],
  )

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await api.costs({
        from: range.from ?? undefined,
        to: range.to ?? undefined,
        provider: provider || undefined,
        scope,
      }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [range.from, range.to, provider, scope])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!live) return
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  }, [live, load])

  // Chart buckets: hourly for short ranges, daily otherwise
  const hourly = (sel.ms ?? 0) > 0 && sel.ms! <= 48 * 3600e3
  const chartData = useMemo(() => {
    const buckets = new Map<string, { label: string; usd: number; calls: number; sort: number }>()
    for (const r of data?.rows ?? []) {
      const d = new Date(r.created_at)
      const key = hourly
        ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}`
        : `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
      const label = hourly
        ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit' })
        : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      const b = buckets.get(key) ?? { label, usd: 0, calls: 0, sort: d.getTime() }
      b.usd += r.cost_usd ?? 0
      b.calls += 1
      buckets.set(key, b)
    }
    return [...buckets.values()].sort((a, b2) => a.sort - b2.sort)
  }, [data, hourly])

  const pick = (s: Sel) => { setSel(s); setMenuOpen(false); setLive(false) }

  const selectCls =
    'rounded-md border border-border bg-raised px-2 py-1.5 text-xs text-gray-300 outline-none focus:border-accent'

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 border-b border-border px-5 py-3">
        <h2 className="text-lg font-bold text-white">Logs</h2>
        <span className="text-xs text-gray-500">Costo real por llamada de API</span>
        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={load}
            disabled={loading}
            title="Refrescar"
            className="grid h-8 w-8 place-items-center rounded-md border border-border text-gray-400 hover:text-white disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden />
          </button>
          <select value={provider} onChange={(e) => setProvider(e.target.value)} className={selectCls} aria-label="Proveedor">
            <option value="">Todos los providers</option>
            <option value="apify">Apify</option>
            <option value="openai">OpenAI</option>
          </select>
          <select value={scope} onChange={(e) => setScope(e.target.value)} className={selectCls} aria-label="Ámbito">
            <option value="all">Todo</option>
            <option value="accounts">Canales</option>
            <option value="saved">Videos guardados</option>
          </select>

          {/* Range dropdown — OpenRouter style */}
          <div className="relative isolate">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
              className="flex items-center gap-2 rounded-md border border-border bg-raised px-3 py-1.5 text-xs text-gray-200 hover:border-gray-600"
            >
              {live && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden />}
              <span className="font-mono text-[11px] text-gray-500">
                {sel.kind === 'preset' ? PRESETS.find((p) => p.id === sel.id)?.id : sel.kind === 'custom' ? 'custom' : sel.id}
              </span>
              <span>{live ? 'Live' : sel.label}</span>
              <ChevronDown size={13} className="text-gray-500" aria-hidden />
            </button>
            {menuOpen && (
              <>
                <button aria-hidden tabIndex={-1} className="fixed inset-0 z-40 cursor-default" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 z-50 mt-1 w-80 rounded-xl border border-border bg-raised p-3 shadow-pop">
                  <div className="grid grid-cols-2 gap-x-4">
                    <ul className="space-y-0.5">
                      {PRESETS.map((p) => (
                        <li key={p.id}>
                          <button
                            onClick={() => pick({ kind: 'preset', id: p.id, label: p.label, ms: p.ms })}
                            className={`flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 text-left text-xs hover:bg-white/5 ${
                              sel.kind === 'preset' && sel.id === p.id ? 'text-accent' : 'text-gray-300'
                            }`}
                          >
                            <span className="w-8 font-mono text-[10px] text-gray-500">{p.id}</span>
                            {p.label}
                            {sel.kind === 'preset' && sel.id === p.id && <Check size={12} className="ml-auto" aria-hidden />}
                          </button>
                        </li>
                      ))}
                    </ul>
                    <ul className="space-y-1 border-l border-border pl-4">
                      {CALENDAR.flat().map((c) => (
                        <li key={c.id}>
                          <button
                            onClick={() => pick({ kind: 'calendar', id: c.id, label: c.label })}
                            className={`flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 text-left text-xs hover:bg-white/5 ${
                              sel.kind === 'calendar' && sel.id === c.id ? 'text-accent' : 'text-gray-300'
                            }`}
                          >
                            <CalendarDays size={11} className="text-gray-600" aria-hidden />
                            {c.label}
                            {sel.kind === 'calendar' && sel.id === c.id && <Check size={12} className="ml-auto" aria-hidden />}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="mt-2 border-t border-border pt-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)}
                        aria-label="Desde"
                        className={`${selectCls} flex-1 [color-scheme:dark]`}
                      />
                      <span className="text-[10px] text-gray-500">→</span>
                      <input
                        type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)}
                        aria-label="Hasta"
                        className={`${selectCls} flex-1 [color-scheme:dark]`}
                      />
                      <button
                        onClick={() => pick({ kind: 'custom', id: 'custom', label: `${customFrom || '…'} → ${customTo || '…'}` })}
                        disabled={!customFrom}
                        className="rounded-md bg-accent px-2 py-1.5 text-[11px] font-medium text-white disabled:opacity-40"
                      >
                        Aplicar
                      </button>
                    </div>
                  </div>
                  <button
                    onClick={() => { setLive((v) => !v); setMenuOpen(false) }}
                    className={`mt-1 flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 text-left text-xs hover:bg-white/5 ${live ? 'text-emerald-400' : 'text-gray-300'}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-emerald-400' : 'bg-gray-600'}`} aria-hidden />
                    Live
                    <span className="ml-auto text-[10px] text-gray-600">auto-refresh 10s</span>
                  </button>
                </div>
              </>
            )}
          </div>
          <button
            onClick={onClose}
            title="Cerrar logs"
            className="grid h-8 w-8 place-items-center rounded-md border border-border text-gray-400 hover:text-white"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      </div>

      {/* KPI chips */}
      <div className="flex items-center gap-3 border-b border-border px-5 py-2.5 text-xs">
        <span className="text-gray-500">Total del período:</span>
        <span className="font-display text-base font-bold text-white">
          {fmtUsd(data?.summary.total_usd ?? 0)}
        </span>
        <span className="rounded-full border border-border px-2 py-0.5 text-gray-400">
          Apify <b className="text-gray-200">{fmtUsd(data?.summary.by_provider.apify ?? 0)}</b>
        </span>
        <span className="rounded-full border border-border px-2 py-0.5 text-gray-400">
          OpenAI <b className="text-gray-200">{fmtUsd(data?.summary.by_provider.openai ?? 0)}</b>
        </span>
        <span className="text-gray-600">{data?.summary.count ?? 0} llamadas</span>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-border px-5">
        {(
          [
            ['generations', 'Generations'],
            ['accounts', 'Por canal'],
            ['posts', 'Por video'],
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            aria-current={tab === k ? 'page' : undefined}
            className={`border-b-2 px-3 py-2.5 text-sm transition-colors ${
              tab === k
                ? 'border-accent text-white'
                : 'border-transparent text-gray-500 hover:text-gray-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        {error && <p className="mb-3 text-sm text-red-400">Error: {error}</p>}

        {/* Chart */}
        <div className="mb-5 h-44 rounded-xl border border-border bg-panel p-3">
          {chartData.length === 0 ? (
            <div className="grid h-full place-items-center text-xs text-gray-600">
              Sin llamadas de API en este período — los costos se registran al scrapear, refrescar, comentar o transcribir.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                <XAxis
                  dataKey="label" tick={{ fontSize: 10, fill: '#6e768a' }}
                  axisLine={false} tickLine={false} minTickGap={24}
                />
                <YAxis
                  tick={{ fontSize: 10, fill: '#6e768a' }} axisLine={false} tickLine={false}
                  tickFormatter={(v: number) => `$${v.toFixed(3)}`} width={56}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(255,0,51,0.08)' }}
                  contentStyle={{ background: '#1c202b', border: '1px solid #272c39', borderRadius: 10, fontSize: 12 }}
                  formatter={(v) => [`$${Number(v ?? 0).toFixed(5)}`, 'Costo']}
                  labelFormatter={(l) => `${l}`}
                />
                <Bar dataKey="usd" fill="#ff0033" radius={[4, 4, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Generations table */}
        {tab === 'generations' && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-gray-500">
                <th className="pb-2 pr-4 font-medium">Fecha</th>
                <th className="pb-2 pr-4 font-medium">Servicio</th>
                <th className="pb-2 pr-4 font-medium">Provider</th>
                <th className="pb-2 pr-4 font-medium">Contexto</th>
                <th className="pb-2 pr-4 font-medium text-right">Items</th>
                <th className="pb-2 pr-4 font-medium text-right">Unidades</th>
                <th className="pb-2 font-medium text-right">Costo</th>
              </tr>
            </thead>
            <tbody>
              {(data?.rows ?? []).map((r) => (
                <tr key={r.id} className="border-b border-border/40 text-gray-300 hover:bg-white/[0.03]">
                  <td className="py-2 pr-4 whitespace-nowrap text-gray-400">{fmtDate(r.created_at)}</td>
                  <td className="py-2 pr-4">
                    <span className="text-gray-200">{r.service.split('/').pop()}</span>
                    <span className="ml-1.5 text-gray-500">{OP_LABEL[r.operation] ?? r.operation}</span>
                  </td>
                  <td className="py-2 pr-4 text-gray-400">{PROVIDER_LABEL[r.provider] ?? r.provider}</td>
                  <td className="py-2 pr-4">
                    {r.post_id && onOpenPost ? (
                      <button onClick={() => onOpenPost(r.post_id!)} className="inline-flex items-center gap-1 text-accent hover:underline">
                        {contextOf(r)} <ExternalLink size={10} aria-hidden />
                      </button>
                    ) : (
                      contextOf(r)
                    )}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums text-gray-400">{r.items ?? '—'}</td>
                  <td className="py-2 pr-4 text-right tabular-nums text-gray-400">
                    {r.units == null ? '—' : r.unit_kind === 'minutes'
                      ? `${r.units.toFixed(2)} min`
                      : `${r.units.toFixed(4)} CU`}
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    <span className="text-white">{fmtUsd(r.cost_usd)}</span>
                    {r.estimated === 1 && r.cost_usd != null && (
                      <span className="ml-1 rounded bg-raised px-1 text-[9px] text-gray-500" title="Costo estimado (el provider no reportó el total)">est.</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* By account */}
        {tab === 'accounts' && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-gray-500">
                <th className="pb-2 pr-4 font-medium">Canal</th>
                <th className="pb-2 pr-4 font-medium text-right">Llamadas</th>
                <th className="pb-2 font-medium text-right">Costo total</th>
              </tr>
            </thead>
            <tbody>
              {(data?.by_profile ?? []).map((p) => (
                <tr key={p.username} className="border-b border-border/40 text-gray-300 hover:bg-white/[0.03]">
                  <td className="py-2 pr-4 text-white">@{p.username}</td>
                  <td className="py-2 pr-4 text-right tabular-nums text-gray-400">{p.runs}</td>
                  <td className="py-2 text-right tabular-nums text-white">{fmtUsd(p.cost_usd)}</td>
                </tr>
              ))}
              {data && data.by_profile.length === 0 && (
                <tr><td colSpan={3} className="py-6 text-center text-gray-600">Sin datos</td></tr>
              )}
            </tbody>
          </table>
        )}

        {/* By video */}
        {tab === 'posts' && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-gray-500">
                <th className="pb-2 pr-4 font-medium">Video</th>
                <th className="pb-2 pr-4 font-medium text-right">Llamadas</th>
                <th className="pb-2 font-medium text-right">Costo total</th>
              </tr>
            </thead>
            <tbody>
              {(data?.by_post ?? []).map((p) => (
                <tr key={p.post_id} className="border-b border-border/40 text-gray-300 hover:bg-white/[0.03]">
                  <td className="py-2 pr-4">
                    {onOpenPost ? (
                      <button onClick={() => onOpenPost(p.post_id)} className="inline-flex items-center gap-1.5 text-accent hover:underline">
                        {p.short_code ?? p.post_id} <ExternalLink size={10} aria-hidden />
                      </button>
                    ) : (
                      p.short_code ?? p.post_id
                    )}
                    {p.url && (
                      <a href={p.url} target="_blank" rel="noreferrer" className="ml-2 text-gray-600 hover:text-gray-400" title="Abrir en YouTube">
                        <ExternalLink size={10} className="inline" aria-hidden />
                      </a>
                    )}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums text-gray-400">{p.runs}</td>
                  <td className="py-2 text-right tabular-nums text-white">{fmtUsd(p.cost_usd)}</td>
                </tr>
              ))}
              {data && data.by_post.length === 0 && (
                <tr><td colSpan={3} className="py-6 text-center text-gray-600">Sin datos por video todavía</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
