import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

type ToastKind = 'success' | 'error' | 'info' | 'warning'

interface Toast {
  id: number
  kind: ToastKind
  message: string
  duration: number
}

interface ToastApi {
  success: (message: string) => void
  error: (message: string) => void
  info: (message: string) => void
  warning: (message: string) => void
}

const ToastContext = createContext<ToastApi | null>(null)

/** Notifications from anywhere in the tree: `const toast = useToast()` then
 *  `toast.success('…')` / `toast.error('…')` / `toast.info('…')`. */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast debe usarse dentro de <ToastProvider>')
  return ctx
}

const KIND_ICON: Record<ToastKind, LucideIcon> = {
  success: CheckCircle2,
  error: XCircle,
  info: Info,
  warning: AlertTriangle,
}

const KIND_ACCENT: Record<ToastKind, string> = {
  success: 'text-emerald-400',
  error: 'text-red-400',
  info: 'text-sky-400',
  warning: 'text-amber-400',
}

const KIND_BAR: Record<ToastKind, string> = {
  success: 'bg-emerald-400',
  error: 'bg-red-400',
  info: 'bg-sky-400',
  warning: 'bg-amber-400',
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const [closing, setClosing] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startedAt = useRef(Date.now())
  const remaining = useRef(toast.duration)
  // Progress bar runs on a pure CSS animation; pausing the toast also
  // pauses the bar, so both always stay in sync.
  const barRef = useRef<HTMLDivElement>(null)

  const beginClose = useCallback(() => {
    setClosing((already) => {
      if (!already) {
        // Give the slide-out animation time to finish before unmounting.
        setTimeout(() => onDismiss(toast.id), 180)
      }
      return true
    })
  }, [onDismiss, toast.id])

  const startTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    startedAt.current = Date.now()
    timer.current = setTimeout(beginClose, remaining.current)
  }, [beginClose])

  useEffect(() => {
    startTimer()
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [startTimer])

  const pause = () => {
    if (timer.current) clearTimeout(timer.current)
    remaining.current -= Date.now() - startedAt.current
    if (barRef.current) barRef.current.style.animationPlayState = 'paused'
  }
  const resume = () => {
    startTimer()
    if (barRef.current) barRef.current.style.animationPlayState = 'running'
  }

  const Icon = KIND_ICON[toast.kind]

  return (
    <div
      role="alert"
      onMouseEnter={pause}
      onMouseLeave={resume}
      className={`pointer-events-auto relative w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-panel shadow-pop ${
        closing ? 'toast-out' : 'toast-in'
      }`}
    >
      <div className="flex items-start gap-2.5 px-3.5 py-3">
        <Icon size={17} className={`mt-px shrink-0 ${KIND_ACCENT[toast.kind]}`} aria-hidden />
        <p className="min-w-0 flex-1 text-[13px] leading-snug text-gray-200 break-words">
          {toast.message}
        </p>
        <button
          onClick={beginClose}
          aria-label="Cerrar notificación"
          className="shrink-0 rounded p-0.5 text-gray-500 hover:text-white"
        >
          <X size={14} aria-hidden />
        </button>
      </div>
      <div
        ref={barRef}
        className={`toast-progress absolute bottom-0 left-0 h-[2px] ${KIND_BAR[toast.kind]} opacity-70`}
        style={{ animationDuration: `${toast.duration}ms` }}
        aria-hidden
      />
    </div>
  )
}

let nextId = 1

/** Toast stack, top-right corner. Mount once near the root. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const push = useCallback((kind: ToastKind, message: string) => {
    const duration = kind === 'error' ? 7000 : 4500
    setToasts((prev) => [...prev.slice(-4), { id: nextId++, kind, message, duration }])
  }, [])

  const api = useRef<ToastApi>({
    success: (m) => push('success', m),
    error: (m) => push('error', m),
    info: (m) => push('info', m),
    warning: (m) => push('warning', m),
  }).current
  // Keep closures fresh if push ever changes identity.
  api.success = (m) => push('success', m)
  api.error = (m) => push('error', m)
  api.info = (m) => push('info', m)
  api.warning = (m) => push('warning', m)

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed right-4 top-4 z-[95] flex flex-col items-end gap-2">
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  )
}
