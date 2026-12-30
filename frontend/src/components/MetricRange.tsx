import { useMemo } from 'react'

export const fmtShort = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M`
  : n >= 1000 ? `${(n / 1000).toFixed(1)}K`
  : `${Math.round(n * 10) / 10}`

const BINS = 24

/** Dual-thumb range slider over the metric's real distribution.
 *  Shows a histogram of values; thumbs constrain [min,max].
 *  Empty string min/max = unconstrained. */
export default function MetricRange({
  label,
  values,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string
  values: number[]
  min: string
  max: string
  step?: number
  onChange: (min: string, max: string) => void
}) {
  const lo = useMemo(() => (values.length ? Math.min(...values) : 0), [values])
  const hi = useMemo(() => (values.length ? Math.max(...values) : 0), [values])

  const loV = min === '' ? lo : Number(min)
  const hiV = max === '' ? hi : Number(max)

  const bins = useMemo(() => {
    if (hi <= lo) return []
    const counts = new Array(BINS).fill(0)
    for (const v of values) {
      const i = Math.min(BINS - 1, Math.floor(((v - lo) / (hi - lo)) * BINS))
      counts[i]++
    }
    const peak = Math.max(...counts)
    return counts.map((c, i) => {
      const binLo = lo + (i / BINS) * (hi - lo)
      const binHi = lo + ((i + 1) / BINS) * (hi - lo)
      // a bin is "in range" if it overlaps the selected [loV, hiV]
      const inRange = binHi > loV && binLo <= hiV
      return { h: peak > 0 ? c / peak : 0, inRange }
    })
  }, [values, lo, hi, loV, hiV])

  const setMin = (v: number) => onChange(v <= lo ? '' : String(v), max)
  const setMax = (v: number) => onChange(min, v >= hi ? '' : String(v))

  if (values.length === 0 || hi <= lo) {
    return (
      <div className="min-w-44 flex-1">
        <p className="text-[11px] font-medium text-gray-500 mb-1">{label}</p>
        <p className="text-[11px] text-gray-600">sin datos</p>
      </div>
    )
  }

  return (
    <div className="min-w-44 flex-1 max-w-56">
      <div className="flex items-baseline justify-between mb-1">
        <p className="text-[11px] font-medium text-gray-500">{label}</p>
        <p className="text-[11px] text-gray-400 font-mono">
          {fmtShort(loV)} – {fmtShort(hiV)}
        </p>
      </div>
      {/* histogram */}
      <div className="flex items-end gap-px h-8 mb-0.5">
        {bins.map((b, i) => (
          <div
            key={i}
            className={`flex-1 rounded-t-sm transition-colors ${
              b.inRange ? 'bg-accent/70' : 'bg-gray-600/40'
            }`}
            style={{ height: `${Math.max(6, b.h * 100)}%` }}
          />
        ))}
      </div>
      {/* dual range slider */}
      <div className="metric-slider">
        <div
          className="absolute top-1/2 -translate-y-1/2 h-1 rounded bg-sky-500/60"
          style={{
            left: `${((loV - lo) / (hi - lo)) * 100}%`,
            width: `${((hiV - loV) / (hi - lo)) * 100}%`,
          }}
        />
        <input
          type="range" min={lo} max={hi} step={step}
          value={loV}
          style={{ zIndex: loV > hi - (hi - lo) * 0.08 ? 6 : 3 }}
          onChange={(e) => setMin(Math.min(Number(e.target.value), hiV))}
        />
        <input
          type="range" min={lo} max={hi} step={step}
          value={hiV}
          style={{ zIndex: 4 }}
          onChange={(e) => setMax(Math.max(Number(e.target.value), loV))}
        />
      </div>
      <div className="flex justify-between text-[9px] text-gray-600 font-mono">
        <span>{fmtShort(lo)}</span>
        <span>{fmtShort(hi)}</span>
      </div>
    </div>
  )
}
