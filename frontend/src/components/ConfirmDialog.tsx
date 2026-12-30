import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Trash2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export interface ConfirmOptions {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  /** Red destructive styling — use for irreversible actions. */
  danger?: boolean
  icon?: LucideIcon
}

type ConfirmFn = (opts: ConfirmOptions) => Promise<boolean>

const ConfirmContext = createContext<ConfirmFn | null>(null)

/** Promise-based replacement for window.confirm():
 *  `if (!(await confirm({ title: '…', danger: true }))) return` */
export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext)
  if (!ctx) throw new Error('useConfirm debe usarse dentro de <ConfirmProvider>')
  return ctx
}

interface PendingConfirm {
  opts: ConfirmOptions
  resolve: (ok: boolean) => void
}

/** Renders the active confirmation request as a modal. Mount once near the
 *  root, inside <ToastProvider> so both are available everywhere. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  const confirm = useCallback<ConfirmFn>((opts) => {
    return new Promise<boolean>((resolve) => {
      setPending({ opts, resolve })
    })
  }, [])

  const settle = useCallback(
    (ok: boolean) => {
      pending?.resolve(ok)
      setPending(null)
    },
    [pending],
  )

  // Escape cancels; focus lands on Cancel by default so a destructive
  // action can never be triggered by an accidental Enter keystroke.
  useEffect(() => {
    if (!pending) return
    cancelRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') settle(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pending, settle])

  const Icon = pending?.opts.icon ?? (pending?.opts.danger ? Trash2 : AlertTriangle)

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm confirm-in"
          onClick={() => settle(false)}
          role="presentation"
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby={pending.opts.message ? 'confirm-desc' : undefined}
            className="confirm-pop w-full max-w-sm rounded-2xl border border-border bg-surface shadow-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5 px-5 pt-5">
              <span
                className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ring-1 ${
                  pending.opts.danger
                    ? 'bg-red-500/10 text-red-400 ring-red-500/30'
                    : 'bg-amber-500/10 text-amber-400 ring-amber-500/30'
                }`}
                aria-hidden
              >
                <Icon size={18} />
              </span>
              <div className="min-w-0 pt-0.5">
                <h3 id="confirm-title" className="text-sm font-semibold text-white">
                  {pending.opts.title}
                </h3>
                {pending.opts.message && (
                  <p id="confirm-desc" className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-gray-400">
                    {pending.opts.message}
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-4">
              <button
                ref={cancelRef}
                onClick={() => settle(false)}
                className="rounded-lg border border-border px-3.5 py-1.5 text-xs font-medium text-gray-300 hover:border-gray-500 hover:text-white"
              >
                {pending.opts.cancelLabel ?? 'Cancelar'}
              </button>
              <button
                onClick={() => settle(true)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white transition ${
                  pending.opts.danger
                    ? 'bg-red-600 hover:bg-red-500'
                    : 'bg-accent hover:brightness-110'
                }`}
              >
                {pending.opts.confirmLabel ?? 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  )
}
