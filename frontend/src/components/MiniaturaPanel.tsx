import { useEffect, useRef, useState } from 'react'
import { Check, Eraser, Loader2, Pencil, Trash2, Undo2, X } from 'lucide-react'
import { api } from '../api'
import { useConfirm } from './ConfirmDialog'
import type { PostDetail } from '../types'

/* Canvas interno fijo 16:9 — se escala por CSS al ancho del contenedor. */
const W = 1280
const H = 720

interface Stroke {
  color: string
  width: number
  points: { x: number; y: number }[]
}

const COLORS = ['#111827', '#dc2626', '#2563eb', '#16a34a', '#f59e0b', '#ffffff']

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke) {
  if (s.points.length === 0) return
  ctx.strokeStyle = s.color
  ctx.lineWidth = s.width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(s.points[0].x, s.points[0].y)
  for (const p of s.points.slice(1)) ctx.lineTo(p.x, p.y)
  if (s.points.length === 1) ctx.lineTo(s.points[0].x + 0.1, s.points[0].y + 0.1)
  ctx.stroke()
}

function Whiteboard({
  postId,
  savedUrl,
  onSaved,
}: {
  postId: string
  savedUrl: string | null
  onSaved: () => Promise<void>
}) {
  const confirmDialog = useConfirm()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [editing, setEditing] = useState(false)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [color, setColor] = useState(COLORS[1])
  const [penWidth, setPenWidth] = useState(6)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const drawing = useRef(false)
  const current = useRef<Stroke | null>(null)
  const baseImgRef = useRef<HTMLImageElement | null>(null)

  const repaint = () => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, W, H)
    if (baseImgRef.current) ctx.drawImage(baseImgRef.current, 0, 0, W, H)
    for (const s of strokes) drawStroke(ctx, s)
    if (current.current) drawStroke(ctx, current.current)
  }

  // Al entrar en modo edición con un board guardado, se carga como base.
  useEffect(() => {
    if (!editing) return
    baseImgRef.current = null
    if (savedUrl) {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => { baseImgRef.current = img; repaint() }
      img.onerror = () => repaint()
      const sep = savedUrl.includes('?') ? '&' : '?'
      img.src = `${savedUrl}${sep}t=${Date.now()}`
    } else {
      repaint()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  useEffect(() => {
    if (editing) repaint()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes])

  const pos = (e: React.PointerEvent) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const r = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - r.left) / r.width) * W,
      y: ((e.clientY - r.top) / r.height) * H,
    }
  }

  const startStroke = (e: React.PointerEvent) => {
    if (!editing || busy) return
    e.preventDefault()
    drawing.current = true
    current.current = { color, width: penWidth, points: [pos(e)] }
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
  }

  const moveStroke = (e: React.PointerEvent) => {
    if (!drawing.current || !current.current) return
    current.current.points.push(pos(e))
    repaint()
  }

  const endStroke = () => {
    if (!drawing.current || !current.current) return
    drawing.current = false
    if (current.current.points.length > 0) {
      setStrokes((prev) => [...prev, current.current as Stroke])
    }
    current.current = null
  }

  const save = async () => {
    const canvas = canvasRef.current
    if (!canvas) return
    setBusy(true)
    setMsg('')
    try {
      repaint()
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
      if (!blob) throw new Error('No se pudo exportar el dibujo')
      await api.saveThumbBoard(postId, blob)
      await onSaved()
      setEditing(false)
      setStrokes([])
      setMsg('Pizarra guardada')
    } catch (e) {
      setMsg(`Error: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const removeBoard = async () => {
    if (!(await confirmDialog({
      title: 'Borrar la pizarra guardada',
      message: 'La imagen de la pizarra se eliminará de forma permanente.',
      confirmLabel: 'Borrar',
      danger: true,
    }))) return
    setBusy(true)
    try {
      await api.deleteThumbBoard(postId)
      await onSaved()
      setStrokes([])
      setMsg('Pizarra eliminada')
    } catch (e) {
      setMsg(`Error: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const cancel = () => {
    setEditing(false)
    setStrokes([])
    current.current = null
    drawing.current = false
  }

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-gray-500">
          Pizarra 16:9
        </span>
        <div className="flex items-center gap-1.5">
          {editing ? (
            <>
              {COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  aria-label={`Color ${c}`}
                  className={`h-5 w-5 rounded-full border ${
                    color === c ? 'ring-2 ring-accent border-transparent' : 'border-gray-500'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <select
                value={penWidth}
                onChange={(e) => setPenWidth(Number(e.target.value))}
                aria-label="Grosor del trazo"
                className="rounded border border-border bg-raised px-1 py-0.5 text-[10px] text-gray-300"
              >
                <option value={3}>Fino</option>
                <option value={6}>Medio</option>
                <option value={12}>Grueso</option>
              </select>
              <button
                onClick={() => setStrokes((s) => s.slice(0, -1))}
                disabled={strokes.length === 0 || busy}
                title="Deshacer último trazo"
                className="rounded-md border border-border p-1 text-gray-300 hover:border-accent disabled:opacity-40"
              >
                <Undo2 size={13} aria-hidden />
              </button>
              <button
                onClick={() => setStrokes([])}
                disabled={strokes.length === 0 || busy}
                title="Limpiar pizarra"
                className="rounded-md border border-border p-1 text-gray-300 hover:border-accent disabled:opacity-40"
              >
                <Eraser size={13} aria-hidden />
              </button>
              <button
                onClick={save}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-600 px-2 py-1 text-[11px] text-emerald-400 hover:bg-emerald-600/10 disabled:opacity-40"
              >
                {busy ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <Check size={12} aria-hidden />}
                Guardar
              </button>
              <button
                onClick={cancel}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-gray-300 hover:border-accent disabled:opacity-40"
              >
                <X size={12} aria-hidden />
                Cancelar
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() => setEditing(true)}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-gray-300 hover:border-accent"
              >
                <Pencil size={12} aria-hidden />
                {savedUrl ? 'Editar' : 'Dibujar'}
              </button>
              {savedUrl && (
                <button
                  onClick={removeBoard}
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-md border border-red-800 px-2 py-1 text-[11px] text-red-400 hover:bg-red-600/10 disabled:opacity-40"
                >
                  <Trash2 size={12} aria-hidden />
                  Borrar
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border">
        {editing ? (
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            onPointerDown={startStroke}
            onPointerMove={moveStroke}
            onPointerUp={endStroke}
            onPointerLeave={endStroke}
            className="block aspect-video w-full cursor-crosshair bg-white touch-none"
          />
        ) : savedUrl ? (
          <img src={savedUrl} alt="Pizarra guardada" className="block aspect-video w-full bg-white object-contain" />
        ) : (
          <button
            onClick={() => setEditing(true)}
            className="flex aspect-video w-full flex-col items-center justify-center gap-2 bg-white/5 text-gray-500 transition-colors hover:bg-white/10 hover:text-gray-300"
          >
            <Pencil size={20} aria-hidden />
            <span className="text-xs">Pizarra en blanco — haz click para dibujar</span>
          </button>
        )}
      </div>
      {msg && <p className="mt-1.5 text-[11px] text-gray-500">{msg}</p>}
    </div>
  )
}

export default function MiniaturaPanel({
  post,
  onReload,
}: {
  post: PostDetail
  onReload: () => Promise<void>
}) {
  const [editingText, setEditingText] = useState(false)
  const [draft, setDraft] = useState(post.thumb_text ?? '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const thumb = post.media.image ?? post.display_url

  const saveText = async () => {
    setBusy(true)
    setMsg('')
    try {
      await api.saveThumbText(post.id, draft)
      await onReload()
      setEditingText(false)
      setMsg('Texto guardado')
    } catch (e) {
      setMsg(`Error: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const cancelText = () => {
    setDraft(post.thumb_text ?? '')
    setEditingText(false)
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {/* Columna izquierda: miniatura + pizarra */}
      <div className="space-y-4">
        <div>
          <span className="mb-2 block text-[11px] font-medium uppercase tracking-wide text-gray-500">
            Miniatura
          </span>
          {thumb ? (
            <img
              src={thumb}
              alt={post.caption ?? 'Miniatura del video'}
              className="block aspect-video w-full rounded-xl border border-border object-cover"
            />
          ) : (
            <div className="flex aspect-video w-full items-center justify-center rounded-xl border border-border bg-black/40 text-xs text-gray-600">
              sin miniatura
            </div>
          )}
        </div>
        <Whiteboard
          postId={post.id}
          savedUrl={post.media.thumb_board ?? null}
          onSaved={onReload}
        />
      </div>

      {/* Columna derecha: texto extraído / notas de la miniatura */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wide text-gray-500">
            Texto de la miniatura
          </span>
          {!editingText ? (
            <button
              onClick={() => setEditingText(true)}
              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-gray-300 hover:border-accent"
            >
              <Pencil size={12} aria-hidden />
              {post.thumb_text ? 'Editar' : 'Escribir'}
            </button>
          ) : (
            <span className="flex items-center gap-1.5">
              <button
                onClick={saveText}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-600 px-2 py-1 text-[11px] text-emerald-400 hover:bg-emerald-600/10 disabled:opacity-40"
              >
                {busy ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <Check size={12} aria-hidden />}
                Guardar
              </button>
              <button
                onClick={cancelText}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-gray-300 hover:border-accent disabled:opacity-40"
              >
                <X size={12} aria-hidden />
                Cancelar
              </button>
            </span>
          )}
        </div>

        {editingText ? (
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoFocus
            rows={14}
            placeholder={'Transcribe aquí los textos que aparecen en la miniatura, hooks, colores, composición…'}
            className="w-full rounded-xl border border-accent/50 bg-raised p-3 text-sm leading-relaxed text-gray-200 outline-none placeholder:text-gray-600 focus:border-accent"
          />
        ) : post.thumb_text ? (
          <div className="whitespace-pre-wrap rounded-xl border border-border bg-raised/50 p-3 text-sm leading-relaxed text-gray-300">
            {post.thumb_text}
          </div>
        ) : (
          <button
            onClick={() => setEditingText(true)}
            className="flex w-full items-center justify-center rounded-xl border border-dashed border-border py-10 text-xs text-gray-500 transition-colors hover:border-accent hover:text-gray-300"
          >
            Aún no hay texto — haz click para escribirlo
          </button>
        )}
        {msg && <p className="mt-1.5 text-[11px] text-gray-500">{msg}</p>}
        <p className="mt-3 text-[11px] leading-relaxed text-gray-600">
          Usa este espacio para extraer los textos de la miniatura (titulares, números,
          palabras hook) y anotar qué elementos visuales funcionan. La pizarra de la
          izquierda sirve para marcar zonas o bocetar variantes en el mismo formato 16:9.
        </p>
      </div>
    </div>
  )
}
