import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronRight, Circle, X, XCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

interface LogEntry {
  id: number
  ts: string
  level: 'info' | 'ok' | 'warn' | 'error' | 'step'
  source: string
  job_id: string | null
  message: string
}

const LEVEL_STYLE: Record<string, string> = {
  step: 'text-sky-400',
  info: 'text-gray-300',
  ok: 'text-emerald-400',
  warn: 'text-amber-400',
  error: 'text-red-400',
}

const LEVEL_ICON: Record<string, LucideIcon> = {
  step: ChevronRight,
  info: Circle,
  ok: Check,
  warn: AlertTriangle,
  error: XCircle,
}

/** Floating pipeline-logs panel, bottom-right corner. Polls /api/logs incrementally. */
export default function LogPanel() {
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<LogEntry[]>([])
  const [hasError, setHasError] = useState(false)
  const lastId = useRef(0)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let stopped = false
    const tick = async () => {
      try {
        const res = await fetch(`/api/logs?after_id=${lastId.current}&limit=300`)
        if (!res.ok) return
        const rows: LogEntry[] = await res.json()
        if (rows.length > 0 && !stopped) {
          lastId.current = rows[rows.length - 1].id
          setEntries((prev) => [...prev, ...rows].slice(-500))
          if (rows.some((r) => r.level === 'error')) setHasError(true)
        }
      } catch {
        /* backend down — keep polling */
      }
    }
    const iv = setInterval(tick, 1500)
    tick()
    return () => {
      stopped = true
      clearInterval(iv)
    }
  }, [])

  useEffect(() => {
    boxRef.current?.scrollTo({ top: boxRef.current.scrollHeight })
  }, [entries, open])

  const clear = async () => {
    await fetch('/api/logs', { method: 'DELETE' })
    setEntries([])
    lastId.current = 0
    setHasError(false)
  }

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end">
      {open && (
        <div className="mb-2 w-[480px] max-w-[90vw] rounded-xl border border-border bg-panel shadow-pop flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-surface/60">
            <span className="text-xs font-semibold text-white">Pipeline logs</span>
            <div className="flex gap-2">
              <button onClick={clear} className="text-[11px] text-gray-400 hover:text-red-400">
                limpiar
              </button>
              <button onClick={() => setOpen(false)} aria-label="Cerrar logs" className="text-gray-400 hover:text-white">
                <X size={14} aria-hidden />
              </button>
            </div>
          </div>
          <div ref={boxRef} className="h-64 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-5">
            {entries.length === 0 && <p className="text-gray-600">Sin logs todavía…</p>}
            {entries.map((e) => (
              <div key={e.id} className="flex gap-2">
                <span className="text-gray-600 shrink-0">
                  {new Date(e.ts).toLocaleTimeString()}
                </span>
                <span className={`shrink-0 flex items-center ${LEVEL_STYLE[e.level] ?? ''}`}>
                  {(() => {
                    const Icon = LEVEL_ICON[e.level] ?? Circle
                    return <Icon size={e.level === 'info' ? 6 : 13} className="mt-[3px]" aria-label={e.level} />
                  })()}
                </span>
                <span className="text-gray-500 shrink-0">[{e.source}]</span>
                <span className={`${LEVEL_STYLE[e.level] ?? 'text-gray-300'} break-all`}>
                  {e.message}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      <button
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium border shadow-lg transition ${
          hasError
            ? 'bg-red-900/80 border-red-500 text-red-200'
            : 'bg-panel border-border text-gray-300 hover:border-gray-500'
        }`}
      >
        <span className={`w-2 h-2 rounded-full ${hasError ? 'bg-red-400' : 'bg-emerald-400'}`} />
        Logs {entries.length > 0 && `(${entries.length})`}
      </button>
    </div>
  )
}
