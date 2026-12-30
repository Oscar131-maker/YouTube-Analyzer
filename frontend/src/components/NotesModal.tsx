import { useEffect, useState } from 'react'
import { Check, Loader2, X, XCircle } from 'lucide-react'
import { api } from '../api'
import type { ProfileNote } from '../types'

const KIND_LABEL: Record<string, string> = {
  works: 'Funciona',
  doesnt_work: 'No funciona',
  general: 'Nota',
}
const KIND_COLOR: Record<string, string> = {
  works: 'text-emerald-400',
  doesnt_work: 'text-red-400',
  general: 'text-gray-500',
}

/** Channel-level modal: every note across the channel's videos. */
export default function NotesModal({
  username,
  onOpenPost,
  onClose,
}: {
  username: string
  onOpenPost: (postId: string) => void
  onClose: () => void
}) {
  const [notes, setNotes] = useState<ProfileNote[] | null>(null)

  const reload = () => api.profileNotes(username).then(setNotes)
  useEffect(() => {
    reload()
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [username])

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-2xl max-h-[80vh] overflow-y-auto rounded-xl bg-surface border border-border"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between px-5 py-3 bg-surface/95 border-b border-border backdrop-blur">
          <h3 className="text-sm font-semibold text-white">Notas de @{username}</h3>
          <button onClick={onClose} aria-label="Cerrar" className="text-gray-400 hover:text-white">
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="p-5 space-y-3">
          {notes === null && (
            <p className="flex items-center gap-2 text-sm text-gray-500">
              <Loader2 size={14} className="animate-spin" aria-hidden /> Cargando…
            </p>
          )}
          {notes?.length === 0 && (
            <p className="text-sm text-gray-500">Sin notas en este canal. Agrégalas desde la pestaña "Notas" de cada video.</p>
          )}
          {notes?.map((n) => (
            <div key={n.id} className="rounded-md bg-panel border border-border p-3">
              <div className="flex items-center gap-2 text-xs">
                <span className={`inline-flex items-center gap-1 font-medium ${KIND_COLOR[n.kind] ?? KIND_COLOR.general}`}>
                  {n.kind === 'works' && <Check size={13} aria-hidden />}
                  {n.kind === 'doesnt_work' && <XCircle size={13} aria-hidden />}
                  {KIND_LABEL[n.kind] ?? n.kind}
                </span>
                <span className="text-gray-600">·</span>
                <button
                  onClick={() => onOpenPost(n.post_id)}
                  className="text-sky-400 hover:underline"
                  title="Abrir el video"
                >
                  {n.post_type === 'Short' ? 'Short' : n.post_type === 'Stream' ? 'Stream' : 'Video'}
                  {n.short_code ? ` · ${n.short_code}` : ''}
                </button>
                {n.post_timestamp && (
                  <span className="text-gray-500">{new Date(n.post_timestamp).toLocaleDateString()}</span>
                )}
                <span className="flex-1" />
                <button
                  onClick={() => api.deleteNote(n.id).then(reload)}
                  className="text-gray-500 hover:text-red-400"
                >
                  borrar
                </button>
              </div>
              <p className="text-sm text-gray-200 mt-1.5 whitespace-pre-wrap">{n.text}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
