import { useEffect, useState } from 'react'
import { api, pollJob } from '../api'
import type { Job } from '../types'
import Progress from './Progress'

const LANGUAGES = [
  { value: 'auto', label: 'Auto-detectar' },
  { value: 'es', label: 'Español' },
  { value: 'en', label: 'English' },
]

// Indicative Apify cost per result (~$2.5/1k) — plan-dependent
const estCost = (results: number) =>
  results * 0.0025 < 0.01 ? '(<$0.01 est.)' : `(~$${(results * 0.0025).toFixed(2)} est.)`

export default function ScrapeForm({ onDone }: { onDone: (username: string) => void }) {
  const [url, setUrl] = useState('')
  const [language, setLanguage] = useState('auto')
  const [limit, setLimit] = useState(30)
  const [newerThan, setNewerThan] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [prog, setProg] = useState<number | null>(null)
  const [recoverable, setRecoverable] = useState<Job | null>(null)

  /** Poll a job to completion, updating progress UI along the way. */
  const watch = async (jobId: string, onFinish?: (j: Job) => void) => {
    setBusy(true)
    try {
      const job = await pollJob(jobId, (j) => {
        setProg(j.progress && j.progress > 0 ? j.progress : null)
        setStatus(
          j.status === 'running'
            ? j.detail || 'Scrapeando y descargando media…'
            : j.status,
        )
      })
      setStatus(job.status === 'error' ? `Error: ${job.detail}` : `Listo: ${job.detail}`)
      if (job.status !== 'error') onFinish?.(job)
    } catch (err) {
      setStatus(`Error: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  // Jobs run server-side — re-attach if one is still going (e.g. the tab was
  // closed mid-scrape) and offer free recovery for interrupted ones whose
  // Apify dataset was already paid for.
  useEffect(() => {
    let cancelled = false
    api.jobs().then((list) => {
      if (cancelled) return
      const running = list.find(
        (j) => j.status === 'running' &&
          (j.kind === 'scrape' || j.kind === 'recover'))
      if (running) {
        watch(running.id, (j) => { if (j.username) onDone(j.username) })
        return
      }
      const interrupted = list.find(
        (j) => j.status === 'error' && j.kind === 'scrape' && j.dataset_id)
      if (interrupted) setRecoverable(interrupted)
    }).catch(() => {})
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!url.trim() || busy) return
    setStatus('Lanzando actor de Apify…')
    try {
      const { job_id, username } = await api.scrape({
        url: url.trim(),
        language,
        results_limit: limit,
        only_newer_than: newerThan || null,
        download_media: true,
      })
      await watch(job_id, () => { onDone(username); setUrl('') })
    } catch (err) {
      setStatus(`Error: ${(err as Error).message}`)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
      <div className="flex-1 min-w-[220px]">
        <label className="block text-xs text-gray-400 mb-1">URL del canal o @handle de YouTube</label>
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.youtube.com/@canal o @canal"
          className="w-full rounded-md bg-panel border border-border px-3 py-2 text-sm outline-none focus:border-accent"
        />
      </div>
      <div>
        <label className="block text-xs text-gray-400 mb-1">Idioma del canal</label>
        <select
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          className="rounded-md bg-panel border border-border px-3 py-2 text-sm outline-none focus:border-accent"
        >
          {LANGUAGES.map((l) => (
            <option key={l.value} value={l.value}>{l.label}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-xs text-gray-400 mb-1">Nº videos</label>
        <input
          type="number"
          min={1}
          max={200}
          value={limit}
          onChange={(e) => setLimit(Number(e.target.value))}
          className="w-20 rounded-md bg-panel border border-border px-3 py-2 text-sm outline-none focus:border-accent"
        />
      </div>
      <div>
        <label className="block text-xs text-gray-400 mb-1">Videos desde</label>
        <input
          type="date"
          value={newerThan}
          max={new Date().toISOString().slice(0, 10)}
          onChange={(e) => setNewerThan(e.target.value)}
          className="w-36 rounded-md bg-panel border border-border px-3 py-2 text-sm outline-none focus:border-accent [color-scheme:dark]"
        />
      </div>
      <div className="flex flex-col items-end gap-1">
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-red-600 disabled:opacity-50"
        >
          {busy ? 'Analizando…' : 'Analizar'}
        </button>
        <span className="text-[11px] text-gray-500">
          ≤ {limit} resultados {estCost(limit)}
          {newerThan && ' · solo desde la fecha (filtra en cliente el resto)'}
        </span>
      </div>
      {busy && <Progress value={prog} className="w-full" />}
      {recoverable && !busy && (
        <div className="w-full flex items-center gap-2 rounded-md border border-amber-600/40 bg-amber-600/10 px-3 py-2 text-xs text-amber-200">
          <span className="flex-1">
            Un scrape se interrumpió pero su dataset de Apify ya está pagado —
            puedes recuperarlo sin costo.
          </span>
          <button
            type="button"
            onClick={async () => {
              const job = recoverable
              setRecoverable(null)
              try {
                const { job_id } = await api.recoverJob(job.id)
                await watch(job_id, (j) => { if (j.username) onDone(j.username) })
              } catch (err) {
                setStatus(`Error: ${(err as Error).message}`)
              }
            }}
            className="rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-500"
          >
            Recuperar
          </button>
        </div>
      )}
      {status && (
        <p className={`w-full text-xs ${status.startsWith('Error') ? 'text-red-400' : 'text-gray-400'}`}>
          {status}
        </p>
      )}
    </form>
  )
}
