// Pure report math + light NLP. No React, no API — everything unit-testable.
import type { Post, PostDetail } from '../types'

// ---------- core stats ----------

export const mean = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0

export function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function stdev(xs: number[]): number {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)))
}

export const zScore = (x: number, xs: number[]) =>
  stdev(xs) === 0 ? 0 : (x - mean(xs)) / stdev(xs)

export function percentileOf(xs: number[], x: number): number {
  if (!xs.length) return 0
  return (xs.filter((v) => v <= x).length / xs.length) * 100
}

/** Pearson correlation; 0 when degenerate. */
export function pearson(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length)
  if (n < 3) return 0
  const mx = mean(xs.slice(0, n))
  const my = mean(ys.slice(0, n))
  let num = 0, dx = 0, dy = 0
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my)
    dx += (xs[i] - mx) ** 2
    dy += (ys[i] - my) ** 2
  }
  return dx && dy ? num / Math.sqrt(dx * dy) : 0
}

// ---------- histogram + Gaussian bell ----------

export interface Bin {
  x0: number
  x1: number
  label: string
  count: number
  /** expected count under fitted normal, for the bell overlay */
  bell: number
}

export function histogram(values: number[], nBins = 12): Bin[] {
  const clean = values.filter((v) => v != null && isFinite(v))
  if (!clean.length) return []
  const lo = Math.min(...clean)
  const hi = Math.max(...clean)
  const w = hi === lo ? 1 : (hi - lo) / nBins
  const mu = mean(clean)
  const sd = stdev(clean)
  const bins: Bin[] = Array.from({ length: nBins }, (_, i) => ({
    x0: lo + i * w,
    x1: lo + (i + 1) * w,
    label: `${Math.round(lo + i * w).toLocaleString()}`,
    count: 0,
    bell: 0,
  }))
  for (const v of clean) {
    const i = Math.min(nBins - 1, Math.floor((v - lo) / w))
    bins[i].count++
  }
  if (sd > 0) {
    const k = clean.length * w
    for (const b of bins) {
      const mid = (b.x0 + b.x1) / 2
      b.bell = k * Math.exp(-((mid - mu) ** 2) / (2 * sd * sd)) / (sd * Math.sqrt(2 * Math.PI))
    }
  }
  return bins
}

// ---------- NLP ----------

const STOP = new Set(
  (`el la los las un una unos unas de del al en y o a que se es es en lo su sus por para con no si como más mas pero muy ya este esta esto eso estos estas hay fue son ser ha han al lo le les me mi te ti nos os él ella ellos ellas quien quienes cuyo donde cuando cuanto cada tanto tanta otro otra otros otras mismo misma misma sobre entre hacia hasta desde durante mediante según bajo ante tras sin sino también tampoco aunque pues así ahí aquí allí ` +
    `the a an and or of to in is are was were be been it its this that these those for on at by with from as not no so if but you your we our they their he she his her i me my him them us what which who whom how when where why all any both each few more most other some such only own same than then too very can will just don should now do does did have has had`)
    .split(/\s+/)
    .filter(Boolean),
)

export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-záéíóúüñ#@][a-záéíóúüñ#@\w'-]*/g) ?? [])
    .map((t) => t.replace(/^[@#]/, '#'))
    .filter((t) => t.length > 2 && !STOP.has(t))
}

const CTA_RE =
  /(guarda|salva|save this|comenta|comment below|comparte|share this|etiqueta|tag a|link in bio|enlace en la bio|sígueme|follow me|follow for|mándalo|envía|envia|dm|mandame|escríbeme|escribeme|desliza|swipe|dale like|doble tap|suscríbete|descarga|download)/i

export const hasCta = (caption: string | null) => !!caption && CTA_RE.test(caption)
export const emojiCount = (t: string | null) =>
  (t?.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) ?? []).length
export const questionCount = (t: string | null) => (t?.match(/[?¿]/g) ?? []).length

export interface TermStat {
  term: string
  posts: number
  avgLikes: number
  avgComments: number
}

/** Ranking of title/description terms or hashtags weighted by avg engagement
 *  of the videos using them. */
export function topTerms(posts: Post[], field: 'hashtags' | 'caption' | 'description', n = 15): TermStat[] {
  const acc = new Map<string, { posts: number; likes: number; comments: number }>()
  for (const p of posts) {
    const terms = new Set<string>(
      field === 'hashtags'
        ? (p.hashtags ?? [])
        : tokens(field === 'description'
            ? (p.description ?? '')
            : (p.caption ?? '')),
    )
    for (const t of terms) {
      const a = acc.get(t) ?? { posts: 0, likes: 0, comments: 0 }
      a.posts++
      a.likes += p.likes_count ?? 0
      a.comments += p.comments_count ?? 0
      acc.set(t, a)
    }
  }
  return [...acc.entries()]
    .filter(([, a]) => a.posts >= 2)
    .map(([term, a]) => ({
      term,
      posts: a.posts,
      avgLikes: Math.round(a.likes / a.posts),
      avgComments: Math.round(a.comments / a.posts),
    }))
    .sort((x, y) => y.avgLikes - x.avgLikes)
    .slice(0, n)
}

// ---------- post-level aggregates ----------

export interface ReportData {
  n: number
  likes: number[]
  comments: number[]
  views: number[]
  engagement: number[] // likes+comments per post
  meanLikes: number
  medLikes: number
  sdLikes: number
  /** avg likes/views % over videos with views — normalizes for reach */
  likeRatePct: number | null
  /** avg (likes+comments)/views % — engagement relative to reach */
  engRatePct: number | null
  /** avg views/day since upload — reach velocity */
  meanViewsPerDay: number | null
  top: Post | null
  worst: Post | null
  hits: Post[] // >1σ
  viral: Post[] // >2σ
}

export const viewsPerDay = (p: Post): number | null => {
  if (!p.timestamp || !p.video_play_count) return null
  const days = Math.max(1, (Date.now() - new Date(p.timestamp).getTime()) / 864e5)
  return p.video_play_count / days
}

export function aggregate(posts: Post[]): ReportData {
  const likes = posts.map((p) => p.likes_count ?? 0)
  const comments = posts.map((p) => p.comments_count ?? 0)
  const views = posts.map((p) => p.video_play_count ?? 0)
  const engagement = posts.map((p, i) => likes[i] + comments[i])
  const mu = mean(likes)
  const sd = stdev(likes)
  const sorted = [...posts].sort(
    (a, b) => (b.likes_count ?? 0) + (b.comments_count ?? 0) - ((a.likes_count ?? 0) + (a.comments_count ?? 0)),
  )
  const likeRates = posts.map((p, i) => views[i] > 0 ? (likes[i] / views[i]) * 100 : null)
    .filter((v): v is number => v != null)
  const engRates = posts.map((p, i) => views[i] > 0 ? ((likes[i] + comments[i]) / views[i]) * 100 : null)
    .filter((v): v is number => v != null)
  const perDay = posts.map(viewsPerDay).filter((v): v is number => v != null)
  return {
    n: posts.length,
    likes, comments, views, engagement,
    meanLikes: mu,
    medLikes: median(likes),
    sdLikes: sd,
    likeRatePct: likeRates.length ? mean(likeRates) : null,
    engRatePct: engRates.length ? mean(engRates) : null,
    meanViewsPerDay: perDay.length ? mean(perDay) : null,
    top: sorted[0] ?? null,
    worst: sorted[sorted.length - 1] ?? null,
    hits: posts.filter((p) => (p.likes_count ?? 0) > mu + sd),
    viral: posts.filter((p) => (p.likes_count ?? 0) > mu + 2 * sd),
  }
}

export function byDayHour(posts: Post[]): { dow: number; hour: number; posts: number; eng: number }[] {
  const acc = new Map<string, { posts: number; eng: number }>()
  for (const p of posts) {
    if (!p.timestamp) continue
    const d = new Date(p.timestamp)
    const key = `${d.getDay()}-${d.getHours()}`
    const a = acc.get(key) ?? { posts: 0, eng: 0 }
    a.posts++
    a.eng += (p.likes_count ?? 0) + (p.comments_count ?? 0)
    acc.set(key, a)
  }
  return [...acc.entries()].map(([k, a]) => {
    const [dow, hour] = k.split('-').map(Number)
    return { dow, hour, posts: a.posts, eng: a.eng / a.posts }
  })
}

export interface FormatStat {
  name: string
  posts: number
  avgLikes: number
  avgComments: number
  avgViews: number
}

export function groupAvg(posts: Post[], key: (p: Post) => string): FormatStat[] {
  const acc = new Map<string, { n: number; l: number; c: number; v: number }>()
  for (const p of posts) {
    const k = key(p)
    const a = acc.get(k) ?? { n: 0, l: 0, c: 0, v: 0 }
    a.n++
    a.l += p.likes_count ?? 0
    a.c += p.comments_count ?? 0
    a.v += p.video_play_count ?? 0
    acc.set(k, a)
  }
  return [...acc.entries()]
    .map(([name, a]) => ({
      name,
      posts: a.n,
      avgLikes: Math.round(a.l / a.n),
      avgComments: Math.round(a.c / a.n),
      avgViews: Math.round(a.v / a.n),
    }))
    .sort((x, y) => y.avgLikes - x.avgLikes)
}

// ---------- category cross-analysis ----------

export interface CatRow {
  name: string
  color: string | null
  posts: number
  avgLikes: number
  avgComments: number
  avgViews: number
  /** % above/below global mean likes — the category's "lift" (0 = baseline) */
  lift: number
  /** % of the category's posts above global mean+1σ likes (hit rate) */
  hitRate: number
  /** format with highest avg likes inside this category */
  bestFormat: string | null
}

export interface CatReport {
  globalAvgLikes: number
  rows: CatRow[]
  uncategorized: number
}

/**
 * Per-category performance: posts with several categories count in each.
 * lift = how far a category's avg likes deviates from the global mean;
 * hitRate = share of the category's posts that are statistical hits.
 */
export function byCategory(posts: Post[]): CatReport {
  const likes = posts.map((p) => p.likes_count ?? 0)
  const mu = mean(likes)
  const sd = stdev(likes)
  const acc = new Map<number, { name: string; color: string | null; posts: Post[] }>()
  let uncategorized = 0
  for (const p of posts) {
    if (!p.categories?.length) {
      uncategorized++
      continue
    }
    for (const c of p.categories) {
      const g = acc.get(c.id) ?? { name: c.name, color: c.color, posts: [] }
      g.posts.push(p)
      acc.set(c.id, g)
    }
  }
  const rows: CatRow[] = [...acc.values()].map((g) => {
    const gl = g.posts.map((p) => p.likes_count ?? 0)
    // which format performs best inside this category
    const fmtAcc = new Map<string, { n: number; l: number }>()
    for (const p of g.posts) {
      const f = p.type
      const a = fmtAcc.get(f) ?? { n: 0, l: 0 }
      a.n++
      a.l += p.likes_count ?? 0
      fmtAcc.set(f, a)
    }
    const best = [...fmtAcc.entries()]
      .sort((x, y) => y[1].l / y[1].n - x[1].l / x[1].n)[0]
    return {
      name: g.name,
      color: g.color,
      posts: g.posts.length,
      avgLikes: Math.round(mean(gl)),
      avgComments: Math.round(mean(g.posts.map((p) => p.comments_count ?? 0))),
      avgViews: Math.round(mean(g.posts.map((p) => p.video_play_count ?? 0))),
      lift: mu ? ((mean(gl) - mu) / mu) * 100 : 0,
      hitRate: g.posts.length ? (gl.filter((l) => l > mu + sd).length / g.posts.length) * 100 : 0,
      bestFormat: best ? best[0] : null,
    }
  }).sort((x, y) => y.avgLikes - x.avgLikes)
  return { globalAvgLikes: Math.round(mu), rows, uncategorized }
}

export const durBucket = (d: number | null) =>
  d == null ? 'sin video' : d <= 60 ? '≤1 min (Short)' : d <= 600 ? '1-10 min' : '>10 min'

// ---------- deep analysis (needs PostDetail) ----------

export interface DeepRow {
  wpm: number | null
  hookWords: string[]
  commentCount: number
  hasTranscript: number
}

export function deepAnalyze(details: PostDetail[]): DeepRow {
  let wpmSum = 0, wpmN = 0, hasT = 0, comments = 0
  const hooks = new Map<string, number>()
  for (const d of details) {
    comments += d.comments.length
    if (d.transcript?.text) {
      hasT++
      const dur = d.video_duration ?? 0
      if (dur > 5) {
        wpmSum += (d.transcript.text.split(/\s+/).length / dur) * 60
        wpmN++
      }
      const firstSegs = d.transcript.segments?.filter((s) => s.start < 3) ?? []
      const hookText = firstSegs.map((s) => s.text).join(' ') ||
        d.transcript.text.split(/\s+/).slice(0, 10).join(' ')
      for (const w of tokens(hookText)) hooks.set(w, (hooks.get(w) ?? 0) + 1)
    }
  }
  return {
    wpm: wpmN ? Math.round(wpmSum / wpmN) : null,
    hookWords: [...hooks.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([w]) => w),
    commentCount: comments,
    hasTranscript: hasT,
  }
}
