import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { api, pollJob } from '../api'
import Progress from './Progress'
import type { Profile } from '../types'

/** Estimated Apify price per result (~$2.5/1k for youtube-scraper).
 *  Indicative only — real cost depends on the account's plan. */
const PRICE_PER_RESULT = 0.0025

const usd = (results: number) =>
  results * PRICE_PER_RESULT < 0.01 ? '<$0.01' : `~$${(results * PRICE_PER_RESULT).toFixed(2)}`

const fmtDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString() : '—'

/** Incremental-refresh dropdown: cost-aware scrape modes for an
 *  already-scraped channel (new / window / top-videos / confirmed full). */
export default function RefreshMenu({
  profile,
  onDone,
}: {
  profile: Profile
  onDone: () => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [prog, setProg] = useState<number | null>(null)
  const [confirmFull, setConfirmFull] = useState(false)

  const stored = profile.stored_posts ?? 0

  const run = async (label: string, start: () => Promise<{ job_id: string }>) => {
    setBusy(true)
    setOpen(false)
    setConfirmFull(false)
    setStatus(`${label}: lanzando…`)
    try {
      const { job_id } = await start()
      const job = await pollJob(job_id, (j) => {
        setProg(j.progress && j.progress > 0 ? j.progress : null)
        setStatus(
          j.status === 'running'
            ? j.detail ? `${label}: ${j.detail}` : `${label}: scrapeando…`
            : j.status,
        )
      })
      setStatus(job.status === 'error' ? `Error: ${job.detail}` : `${label}: ${job.detail}`)
      if (job.status !== 'error') onDone()
    } catch (e) {
      setStatus(`Error: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const options: { label: string; hint: string; danger?: boolean; action: () => void }[] = [
    {
      label: 'Solo videos nuevos',
      hint: 'desde el último video guardado — mínimo costo',
      action: () => run('Solo nuevos', () => api.refreshProfile(profile.username, 'new')),
    },
    {
      label: 'Actualizar últimos 30 días',
      hint: 'nuevos + métricas frescas de la ventana reciente',
      action: () => run('Últimos 30 días', () => api.refreshProfile(profile.username, 'window')),
    },
    {
      label: 'Refrescar top 20 por likes',
      hint: `${usd(20)} · una llamada por URL, sin scroll del feed`,
      action: () => run('Top 20', () => api.refreshTopPosts(profile.username, 20)),
    },
    {
      label: 'Re-scrape completo',
      hint: `${usd(stored)}+ · TODOS los videos — solo para reconciliar`,
      danger: true,
      action: () => setConfirmFull(true),
    },
  ]

  return (
    <div className="relative">
      <button
        onClick={() => { setOpen((v) => !v); setConfirmFull(false) }}
        disabled={busy}
        className="px-3 py-1 rounded-full text-xs border border-border text-gray-300 hover:border-accent disabled:opacity-50"
      >
        <RefreshCw size={13} className={busy ? 'animate-spin' : ''} aria-hidden />
        {busy ? 'Actualizando…' : 'Actualizar'}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 rounded-xl border border-border bg-surface shadow-pop z-30 p-2">
          <p className="px-2 py-1 text-[11px] font-medium text-gray-500">
            Refresh incremental — último scrape {fmtDate(profile.scraped_at)}
          </p>
          {!confirmFull ? (
            options.map((o) => (
              <button
                key={o.label}
                onClick={o.action}
                className={`w-full text-left px-2 py-2 rounded-md transition hover:bg-white/5 ${
                  o.danger ? 'text-red-400' : 'text-gray-200'
                }`}
              >
                <span className="block text-xs font-medium">{o.label}</span>
                <span className="block text-[11px] text-gray-500">{o.hint}</span>
              </button>
            ))
          ) : (
            <div className="px-2 py-2 space-y-2">
              <p className="text-xs text-red-300">
                Esto scrapeará el canal completo (~{stored.toLocaleString()} resultados,{' '}
                {usd(stored)}+). ¿Seguro?
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() =>
                    run('Re-scrape completo', () =>
                      api.refreshProfile(profile.username, 'full', Math.max(stored, 5000)))
                  }
                  className="px-3 py-1 rounded-md bg-red-600 text-white text-xs hover:bg-red-500"
                >
                  Sí, scrapear todo
                </button>
                <button
                  onClick={() => setConfirmFull(false)}
                  className="px-3 py-1 rounded-md border border-border text-xs text-gray-300"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {status && (
        <div className="absolute right-0 mt-2 w-72 text-[11px] text-gray-400 bg-surface border border-border rounded-md px-2 py-1.5 z-20">
          {busy && <Progress value={prog} className="mb-1" />}
          <span className={status.startsWith('Error') ? 'text-red-400' : ''}>{status}</span>
        </div>
      )}
    </div>
  )
}
