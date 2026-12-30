/** Shared progress bar.
 *  value = 0..100 → determinate bar;  null → indeterminate slide animation.
 *  Use for any async process (jobs, fetches) so the UI never looks frozen. */
export default function Progress({
  value,
  label,
  className = '',
}: {
  value: number | null
  label?: string
  className?: string
}) {
  const pct = value == null ? null : Math.min(100, Math.max(0, value))
  return (
    <div className={className}>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct ?? undefined}
        aria-label={label ?? 'Progreso'}
        className="h-1.5 w-full overflow-hidden rounded-full border border-border bg-panel"
      >
        {pct == null ? (
          <div className="progress-indeterminate h-full w-1/3 rounded-full bg-accent" />
        ) : (
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-300"
            style={{ width: `${pct}%` }}
          />
        )}
      </div>
      {label && <p className="mt-1 truncate text-[11px] text-gray-500">{label}</p>}
    </div>
  )
}
