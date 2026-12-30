import { Fragment, useMemo, useState } from 'react'
import { ArrowLeft, BarChart3, Check, Download, Heart, Info } from 'lucide-react'
import {
  Bar, CartesianGrid, Cell, ComposedChart, Line, LineChart, ReferenceLine,
  ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts'
import { api } from '../api'
import Progress from './Progress'
import type { Post, PostDetail } from '../types'
import {
  aggregate, byCategory, byDayHour, deepAnalyze, durBucket, emojiCount, groupAvg,
  hasCta, histogram, pearson, questionCount, topTerms,
  type DeepRow,
} from '../report/stats'

const DOW = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const HOUR_B = ['0-4', '4-8', '8-12', '12-16', '16-20', '20-24']

const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n)}`)

function Card({ title, tip, axes, children, className = '' }: {
  title: string; tip?: string; axes?: string; children: React.ReactNode; className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <section className={`rounded-lg border border-border bg-panel p-4 ${className}`}>
      <h3 className="text-[13px] font-semibold text-gray-300 mb-3 flex items-center gap-1.5">
        {title}
        {tip && (
          <button
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label="Cómo leer esta gráfica"
            title="Cómo leer esta gráfica"
            className={`inline-flex cursor-pointer rounded-full p-0.5 transition-colors ${
              open ? 'text-accent bg-accent/10' : 'text-gray-500 hover:text-accent'
            }`}
          >
            <Info size={14} aria-hidden />
          </button>
        )}
      </h3>
      {open && tip && (
        <div className="mb-3 whitespace-pre-line rounded-md border border-accent/30 bg-accent/5 p-3 text-xs leading-relaxed text-gray-300">
          {tip}
          {axes && (
            <p className="mt-2 border-t border-border/50 pt-2 text-[11px] text-gray-500">
              {axes}
            </p>
          )}
        </div>
      )}
      {children}
      {!open && axes && (
        <p className="mt-1.5 text-[10px] text-gray-600">{axes}</p>
      )}
    </section>
  )
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-border bg-panel p-3">
      <p className="text-[11px] font-medium text-gray-500">{label}</p>
      <p className="text-2xl font-display font-bold text-white mt-1">{value}</p>
      {sub && <p className="text-[11px] text-gray-500 mt-0.5">{sub}</p>}
    </div>
  )
}

const chartStyle = {
  contentStyle: { background: '#14141a', border: '1px solid #2a2a33', borderRadius: 8, fontSize: 11 },
  labelStyle: { color: '#9ca3af' },
  itemStyle: { color: '#e5e7eb' },
}

export default function ReportView({ posts, title, followers, savedMode, onClose }: {
  posts: Post[]
  title: string
  followers: number | null
  savedMode: boolean
  onClose: () => void
}) {
  const [deep, setDeep] = useState<DeepRow | null>(null)
  const [deepLoading, setDeepLoading] = useState(false)
  const [deepProg, setDeepProg] = useState('')
  const [deepPct, setDeepPct] = useState(0)
  const [exported, setExported] = useState(false)

  const r = useMemo(() => aggregate(posts), [posts])
  const engRate = followers
    ? ((r.meanLikes + (r.comments.length ? r.comments.reduce((a, b) => a + b, 0) / r.comments.length : 0)) / followers) * 100
    : null

  const histLikes = useMemo(() => histogram(r.likes), [r])
  const histComments = useMemo(() => histogram(r.comments), [r])
  const histViews = useMemo(() => histogram(r.views.filter((v) => v > 0)), [r])

  const timeline = useMemo(() =>
    [...posts]
      .filter((p) => p.timestamp)
      .sort((a, b) => +new Date(a.timestamp!) - +new Date(b.timestamp!))
      .map((p) => ({
        date: new Date(p.timestamp!).toLocaleDateString('es', { month: 'short', day: 'numeric' }),
        eng: (p.likes_count ?? 0) + (p.comments_count ?? 0),
      })), [posts])

  const heat = useMemo(() => byDayHour(posts), [posts])
  const maxHeat = Math.max(1, ...heat.map((h) => h.eng))
  const cell = (dow: number, hb: number) => {
    const lo = hb * 4
    const rows = heat.filter((h) => h.dow === dow && h.hour >= lo && h.hour < lo + 4)
    if (!rows.length) return null
    return rows.reduce((s, x) => s + x.eng * x.posts, 0) / rows.reduce((s, x) => s + x.posts, 0)
  }

  const byType = useMemo(() => groupAvg(posts, (p) => p.type), [posts])
  const catReport = useMemo(() => byCategory(posts), [posts])
  const byDur = useMemo(() => groupAvg(posts, (p) => durBucket(p.video_duration)), [posts])
  const byOwner = useMemo(() => groupAvg(posts, (p) => `@${p.profile_username}`), [posts])

  const scatter = posts.map((p) => ({ x: p.likes_count ?? 0, y: p.comments_count ?? 0 }))
  const meanComments = r.comments.length ? r.comments.reduce((a, b) => a + b, 0) / r.comments.length : 0

  const corrs = useMemo(() => {
    const rows = posts.map((p) => ({
      likes: p.likes_count ?? 0,
      titleLen: (p.caption ?? '').length,
      descLen: (p.description ?? '').length,
      hashtags: p.hashtags?.length ?? 0,
      emojis: emojiCount(p.caption),
      questions: questionCount(p.caption),
    }))
    return [
      { feature: 'Longitud del título', r: pearson(rows.map((x) => x.titleLen), rows.map((x) => x.likes)) },
      { feature: 'Longitud de la descripción', r: pearson(rows.map((x) => x.descLen), rows.map((x) => x.likes)) },
      { feature: 'Nº de hashtags', r: pearson(rows.map((x) => x.hashtags), rows.map((x) => x.likes)) },
      { feature: 'Nº de emojis', r: pearson(rows.map((x) => x.emojis), rows.map((x) => x.likes)) },
      { feature: 'Preguntas en título', r: pearson(rows.map((x) => x.questions), rows.map((x) => x.likes)) },
    ]
  }, [posts])

  const terms = useMemo(() => topTerms(posts, 'description'), [posts])
  const tags = useMemo(() => topTerms(posts, 'hashtags'), [posts])
  const ctaSplit = useMemo(() =>
    groupAvg(posts, (p) => (hasCta(p.description ?? p.caption) ? 'Con CTA' : 'Sin CTA')), [posts])

  const loadDeep = async () => {
    setDeepLoading(true)
    setDeepPct(0)
    const details: PostDetail[] = []
    try {
      for (let i = 0; i < posts.length; i++) {
        setDeepProg(`${i + 1}/${posts.length} videos`)
        setDeepPct(((i + 1) / posts.length) * 100)
        details.push(await api.postDetail(posts[i].id))
      }
      setDeep(deepAnalyze(details))
      setDeepProg('')
    } catch (e) {
      setDeepProg(`Error: ${(e as Error).message}`)
    } finally {
      setDeepLoading(false)
    }
  }

  const exportMd = async () => {
    const css = `<style>body{font-family:ui-monospace,monospace;background:#101014;color:#e5e7eb;max-width:820px;margin:2rem auto;padding:0 1rem}h1{color:#ff0033}h2{border-bottom:1px solid #2a2a33;padding-bottom:.3rem}table{border-collapse:collapse;width:100%;font-size:.85rem}th,td{border:1px solid #2a2a33;padding:.35rem .6rem;text-align:left}th{background:#1c1c24;color:#ff0033}.k{color:#9ca3af}</style>\n\n`
    const tbl = (head: string[], rows: (string | number)[][]) =>
      `| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n` +
      rows.map((r2) => `| ${r2.join(' | ')} |`).join('\n') + '\n'
    const md =
      css +
      `# Reporte — ${title}\n\n<span class="k">Generado: ${new Date().toLocaleString()} · ${r.n} videos</span>\n\n` +
      `## Resumen\n\n` + tbl(['Métrica', 'Valor'], [
        ['Likes media / mediana', `${Math.round(r.meanLikes).toLocaleString()} / ${Math.round(r.medLikes).toLocaleString()}`],
        ['Desv. estándar likes', Math.round(r.sdLikes).toLocaleString()],
        ...(engRate != null ? [['Engagement rate', `${engRate.toFixed(2)}%`]] : []),
        ...(r.likeRatePct != null ? [['Likes / vista', `${r.likeRatePct.toFixed(2)}%`]] : []),
        ...(r.engRatePct != null ? [['Engagement / vista', `${r.engRatePct.toFixed(2)}%`]] : []),
        ...(r.meanViewsPerDay != null ? [['Vistas/día prom.', fmt(r.meanViewsPerDay)]] : []),
        ['Videos >1σ (hits) / >2σ (virales)', `${r.hits.length} / ${r.viral.length}`],
        ['Top video', r.top ? `${(r.top.likes_count ?? 0).toLocaleString()} ♥ ${r.top.url ?? ''}` : '—'],
      ]) +
      `\n## Por formato\n\n` + tbl(['Formato', 'Videos', 'Likes prom.', 'Comentarios prom.', 'Views prom.'],
        byType.map((f) => [f.name, f.posts, f.avgLikes.toLocaleString(), f.avgComments.toLocaleString(), f.avgViews.toLocaleString()])) +
      (catReport.rows.length ? `\n## Por categoría\n\n` + tbl(
        ['Categoría', 'Videos', 'Likes prom.', 'Lift vs media', 'Hit-rate >1σ', 'Formato ganador'],
        catReport.rows.map((c) => [
          c.name, c.posts, c.avgLikes.toLocaleString(),
          `${c.lift > 0 ? '+' : ''}${c.lift.toFixed(0)}%`,
          `${c.hitRate.toFixed(0)}%`, c.bestFormat ?? '—',
        ])) : '') +
      `\n## Correlaciones (r de Pearson vs likes)\n\n` + tbl(['Feature', 'r'], corrs.map((c) => [c.feature, c.r.toFixed(2)])) +
      `\n## Top términos de la descripción\n\n` + tbl(['Término', 'Videos', 'Likes prom.'], terms.map((t) => [t.term, t.posts, t.avgLikes.toLocaleString()])) +
      `\n## Top hashtags\n\n` + tbl(['Hashtag', 'Videos', 'Likes prom.'], tags.map((t) => [`#${t.term}`, t.posts, t.avgLikes.toLocaleString()])) +
      (savedMode ? `\n## Por canal\n\n` + tbl(['Canal', 'Videos', 'Likes prom.'], byOwner.map((f) => [f.name, f.posts, f.avgLikes.toLocaleString()])) : '') +
      (deep ? `\n## Análisis profundo\n\n` + tbl(['Métrica', 'Valor'], [
        ['Words/min', deep.wpm ?? '—'],
        ['Videos con transcript', deep.hasTranscript],
        ['Comentarios scrapeados', deep.commentCount],
        ['Palabras gancho (3s)', deep.hookWords.join(', ') || '—'],
      ]) : '')
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `reporte-${title.replace(/[^\w-]+/g, '_')}.md`
    a.click()
    URL.revokeObjectURL(a.href)
    setExported(true)
    setTimeout(() => setExported(false), 1500)
  }

  const Hist = ({ data, name }: { data: ReturnType<typeof histogram>; name: string }) => (
    <ResponsiveContainer width="100%" height={170}>
      <ComposedChart data={data}>
        <CartesianGrid stroke="#2a2a33" vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 9, fill: '#6b7280' }} interval="preserveStartEnd" />
        <YAxis tick={{ fontSize: 9, fill: '#6b7280' }} allowDecimals={false} />
        <Tooltip {...chartStyle} />
        <Bar dataKey="count" name={name} fill="#ff0033" opacity={0.75} radius={[3, 3, 0, 0]} />
        <Line dataKey="bell" name="Gauss" stroke="#60a5fa" dot={false} strokeWidth={1.5} />
      </ComposedChart>
    </ResponsiveContainer>
  )

  const TermTable = ({ rows, name }: { rows: { term: string; posts: number; avgLikes: number }[]; name: string }) => (
    <table className="w-full text-xs">
      <thead><tr className="text-left text-gray-500">
        <th className="py-1 font-normal">{name}</th><th className="font-normal">Posts</th><th className="font-normal">Likes prom.</th>
      </tr></thead>
      <tbody>
        {rows.slice(0, 10).map((t) => (
          <tr key={t.term} className="border-t border-border/50">
            <td className="py-1 text-gray-200 truncate max-w-[180px]">{t.term}</td>
            <td className="text-gray-400">{t.posts}</td>
            <td className="text-gray-200">{t.avgLikes.toLocaleString()}</td>
          </tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={3} className="py-2 text-gray-500">Datos insuficientes (≥2 posts por término).</td></tr>}
      </tbody>
    </table>
  )

  return (
    <div className="space-y-4">
      {/* header */}
      <div className="flex items-center gap-3 flex-wrap">
        <button onClick={onClose} className="px-3 py-1 rounded-full text-xs border border-border text-gray-300 hover:border-accent">
          <ArrowLeft size={13} aria-hidden /> Volver al grid
        </button>
        <h2 className="inline-flex items-center gap-2 text-base font-semibold text-white">
          <BarChart3 size={16} className="text-accent" aria-hidden /> Reporte de {title}
        </h2>
        <span className="text-xs text-gray-500">{r.n} videos filtrados</span>
        <button
          onClick={exportMd}
          className="ml-auto px-3 py-1 rounded-full text-xs border border-border text-gray-300 hover:border-accent"
        >
          {exported
            ? <><Check size={13} aria-hidden /> Descargado</>
            : <><Download size={13} aria-hidden /> Exportar reporte (.md)</>}
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        <Kpi label="Videos" value={`${r.n}`} />
        <Kpi label="Likes mediana" value={fmt(r.medLikes)} sub={`media ${fmt(r.meanLikes)}`} />
        <Kpi label="Comentarios mediana" value={fmt(r.comments.length ? r.comments.slice().sort((a, b) => a - b)[Math.floor(r.comments.length / 2)] : 0)} />
        <Kpi label="σ likes" value={fmt(r.sdLikes)} />
        {engRate != null && <Kpi label="Engagement rate" value={`${engRate.toFixed(2)}%`} sub={`${followers?.toLocaleString()} suscriptores`} />}
        {r.likeRatePct != null && <Kpi label="Likes / vista" value={`${r.likeRatePct.toFixed(2)}%`} sub="likes ÷ vistas prom." />}
        {r.engRatePct != null && <Kpi label="Eng. / vista" value={`${r.engRatePct.toFixed(2)}%`} sub="(likes+coment.) ÷ vistas" />}
        {r.meanViewsPerDay != null && <Kpi label="Vistas/día" value={fmt(r.meanViewsPerDay)} sub="velocidad media" />}
        <Kpi label="Hits >1σ" value={`${r.hits.length}`} sub={`virales >2σ: ${r.viral.length}`} />
        <Kpi
          label="Top video"
          value={r.top ? fmt((r.top.likes_count ?? 0) + (r.top.comments_count ?? 0)) : '—'}
          sub={r.top ? `${r.top.type} · ${new Date(r.top.timestamp ?? '').toLocaleDateString()}` : ''}
        />
      </div>

      {/* distributions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card title="Distribución likes + campana" axes="Eje X: rango de likes por video · Eje Y: nº de videos" tip={'Cada barra = cuántos videos caen en ese rango de likes. La curva azul es la campana de Gauss esperada (μ, σ de tu data).\n\nCómo leerla: si la mayoría de videos está a la izquierda y pocos muy a la derecha, tu canal depende de virales puntuales. Los videos fuera de la campana a la derecha son los que debes replicar.'}>
          <Hist data={histLikes} name="videos" />
        </Card>
        <Card title="Distribución comentarios + campana" axes="Eje X: rango de comentarios por video · Eje Y: nº de videos" tip={'Igual que likes pero midiendo conversación.\n\nCómo leerla: muchos comentarios = comunidad comprometida (o polémica). Videos a la derecha de la curva generan debate — analiza sus descripciones/CTA.'}>
          <Hist data={histComments} name="videos" />
        </Card>
        <Card title="Distribución views + campana" axes="Eje X: rango de vistas por video · Eje Y: nº de videos" tip={'Solo videos con vistas registradas.\n\nCómo leerla: una campana ancha y plana = alcance impredecible; estrecha = alcance consistente. Compara views vs likes: views altas y likes bajos = el contenido entretiene pero no conecta.'}>
          <Hist data={histViews} name="videos" />
        </Card>
      </div>

      {/* temporal */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="Engagement en el tiempo" axes="Eje X: fecha de publicación · Eje Y: likes + comentarios" tip={'Cada punto = likes + comentarios de un video en orden cronológico.\n\nCómo leerla: busca tendencia, no picos aislados. Pendiente descendente = el formato agota a la audiencia; ascendente = estás mejorando. Picos repetidos tras cierto tipo de video = señal de qué funciona.'}>
          <ResponsiveContainer width="100%" height={170}>
            <LineChart data={timeline}>
              <CartesianGrid stroke="#2a2a33" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 9, fill: '#6b7280' }} />
              <YAxis tick={{ fontSize: 9, fill: '#6b7280' }} />
              <Tooltip {...chartStyle} />
              <Line dataKey="eng" name="likes+comments" stroke="#ff0033" dot={false} strokeWidth={1.5} />
            </LineChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Cuándo funciona — día × hora (engagement prom.)" axes="Eje X: franja horaria · Eje Y: día de la semana" tip={'Cada celda = engagement promedio de los videos publicados ese día y franja horaria. Más intenso = mejor rendimiento. Pasa el mouse para ver el número exacto.\n\nCómo leerla: publica en las celdas más intensas. Ojo: si una celda solo tiene 1 video, el promedio puede engañar — prioriza franjas con varios videos.'}>
          <div className="grid gap-1" style={{ gridTemplateColumns: `2rem repeat(${HOUR_B.length},1fr)` }}>
            <span />
            {HOUR_B.map((h) => <span key={h} className="text-[9px] text-gray-500 text-center">{h}h</span>)}
            {DOW.map((d, dow) => (
              <Fragment key={dow}>
                <span className="text-[9px] text-gray-500 leading-6">{d}</span>
                {HOUR_B.map((_, hb) => {
                  const v = cell(dow, hb)
                  return (
                    <div
                      key={`${dow}-${hb}`}
                      title={v == null ? 'sin videos' : `eng prom. ${Math.round(v).toLocaleString()}`}
                      className="h-6 rounded-sm border border-border/40"
                      style={{ background: v == null ? 'transparent' : `rgba(255,0,51,${0.15 + 0.85 * (v / maxHeat)})` }}
                    />
                  )
                })}
              </Fragment>
            ))}
          </div>
        </Card>
      </div>

      {/* format */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="Por tipo" axes="Eje X: formato (Video/Short/Stream) · Eje Y: promedio" tip={'Likes y comentarios promedio según el formato del video (Video, Short, Stream).\n\nCómo leerla: el formato con más likes prom. es tu caballo ganador — dedícale más volumen. Un formato con pocos videos pero buen promedio = oportunidad no explotada.'}>
          <ResponsiveContainer width="100%" height={160}>
            <ComposedChart data={byType} layout="vertical">
              <XAxis type="number" tick={{ fontSize: 9, fill: '#6b7280' }} />
              <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 9, fill: '#9ca3af' }} />
              <Tooltip {...chartStyle} />
              <Bar dataKey="avgLikes" name="likes prom." fill="#ff0033" radius={[0, 3, 3, 0]} />
              <Bar dataKey="avgComments" name="comments prom." fill="#60a5fa" radius={[0, 3, 3, 0]} />
            </ComposedChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Duración de video (likes prom.)" axes="Eje X: rango de duración · Eje Y: likes promedio" tip={'Agrupa videos por duración y compara likes promedio.\n\nCómo leerla: si ≤1 min (Short) gana, tu audiencia prefiere contenido rápido; si >10 min gana, premia profundidad. Ajusta la duración de tus próximos videos al bucket ganador.'}>
          <ResponsiveContainer width="100%" height={160}>
            <ComposedChart data={byDur}>
              <XAxis dataKey="name" tick={{ fontSize: 9, fill: '#9ca3af' }} />
              <YAxis tick={{ fontSize: 9, fill: '#6b7280' }} />
              <Tooltip {...chartStyle} />
              <Bar dataKey="avgLikes" name="likes prom." fill="#ff0033" radius={[3, 3, 0, 0]} />
            </ComposedChart>
          </ResponsiveContainer>
        </Card>
      </div>

      {/* categories — cross-analysis */}
      {catReport.rows.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card title="Likes prom. por categoría" axes="Eje X: likes promedio · Eje Y: categoría" tip={'Cada barra = likes promedio de los videos con esa categoría (un video con varias categorías cuenta en cada una). La línea azul punteada es la media global del filtro.\n\nCómo leerla: barras por encima de la línea = tus temas ganadores; debajo = temas que arrastran el promedio. No es causalidad — una categoría puede ganar porque le echas más ganas a esos videos.'}>
            <ResponsiveContainer width="100%" height={Math.max(120, catReport.rows.length * 36)}>
              <ComposedChart data={catReport.rows} layout="vertical">
                <XAxis type="number" tick={{ fontSize: 9, fill: '#6b7280' }} />
                <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 9, fill: '#9ca3af' }} />
                <Tooltip {...chartStyle} />
                <ReferenceLine x={catReport.globalAvgLikes} stroke="#60a5fa" strokeDasharray="4 4" />
                <Bar dataKey="avgLikes" name="likes prom." radius={[0, 3, 3, 0]}>
                  {catReport.rows.map((c) => (
                    <Cell key={c.name} fill={c.color ?? '#ff0033'} />
                  ))}
                </Bar>
              </ComposedChart>
            </ResponsiveContainer>
            <p className="text-[10px] text-gray-500 mt-1">
              Línea azul = media global ({catReport.globalAvgLikes.toLocaleString()} likes).
            </p>
          </Card>
          <Card title="Categorías — lift · hit-rate · formato ganador" tip={'Lift = % que el promedio de likes de la categoría supera (o no) la media global. Hit-rate = % de sus videos que son hits estadísticos (>1σ). Formato ganador = el formato con más likes prom. dentro de la categoría.\n\nCómo usarla: lift alto + hit-rate alto = categoría consistentemente buena. Lift alto + hit-rate bajo = promedio inflado por pocos virales. Si el formato ganador difiere del que más usas, ahí hay una oportunidad.'}>
            <table className="w-full text-xs">
              <thead><tr className="text-left text-gray-500">
                <th className="py-1 font-normal">Categoría</th>
                <th className="font-normal">Videos</th>
                <th className="font-normal">Likes prom.</th>
                <th className="font-normal">Lift</th>
                <th className="font-normal">Hit-rate</th>
                <th className="font-normal">Formato ganador</th>
              </tr></thead>
              <tbody>
                {catReport.rows.map((c) => (
                  <tr key={c.name} className="border-t border-border/50">
                    <td className="py-1.5 text-gray-200">
                      <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: c.color ?? '#6e768a' }} aria-hidden />
                      {c.name}
                    </td>
                    <td className="text-gray-400">{c.posts}</td>
                    <td className="text-gray-200">{c.avgLikes.toLocaleString()}</td>
                    <td className={c.lift > 10 ? 'text-emerald-400' : c.lift < -10 ? 'text-red-400' : 'text-gray-400'}>
                      {c.lift > 0 ? '+' : ''}{c.lift.toFixed(0)}%
                    </td>
                    <td className="text-gray-300">{c.hitRate.toFixed(0)}%</td>
                    <td className="text-gray-400">{c.bestFormat ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {catReport.uncategorized > 0 && (
              <p className="text-[10px] text-gray-500 mt-2">
                {catReport.uncategorized} videos sin categoría en este filtro.
              </p>
            )}
          </Card>
        </div>
      )}

      {/* matrix + correlations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="Matriz likes × comments (cuadrantes)" axes="Eje X: likes del video · Eje Y: comentarios del video" tip={'Cada punto es un video. Las líneas azules punteadas son los promedios: dividen el mapa en 4 cuadrantes.\n\nArriba-derecha: virales (likes+comments altos) → replica su formato/tema.\nArriba-izquierda: controversial (muchos comments, pocos likes) → debate, revisa si te conviene.\nAbajo-derecha: sleeper (likes altos, pocos comments) → contenido aspiracional, agrega CTA de comentario.\nAbajo-izquierda: bajo rendimiento → evita repetir.'}>
          <ResponsiveContainer width="100%" height={220}>
            <ScatterChart>
              <CartesianGrid stroke="#2a2a33" />
              <XAxis dataKey="x" name="likes" tick={{ fontSize: 9, fill: '#6b7280' }} />
              <YAxis dataKey="y" name="comments" tick={{ fontSize: 9, fill: '#6b7280' }} />
              <Tooltip {...chartStyle} cursor={{ strokeDasharray: '3 3' }} />
              <ReferenceLine x={r.meanLikes} stroke="#60a5fa" strokeDasharray="4 4" />
              <ReferenceLine y={meanComments} stroke="#60a5fa" strokeDasharray="4 4" />
              <Scatter data={scatter} fill="#ff0033" />
            </ScatterChart>
          </ResponsiveContainer>
          <p className="text-[11px] text-gray-500 mt-1">
            Cuadrantes: ↑↑ viral · comentarios↑/likes↓ controversial · likes↑/comentarios↓ sleeper
          </p>
        </Card>
        <Card title="Correlaciones vs likes (Pearson r)" axes="Eje X: correlación r (-1 a +1) · Eje Y: característica medida" tip={'r va de -1 a +1: positivo = más de eso → más likes; negativo = más de eso → menos likes; ~0 = no influye.\n\nCómo usarla: r>0.3 fuerte → potencia ese feature (ej. si “preguntas” es positivo, cierra captions con pregunta). r<-0.3 → reduce ese feature. Verde = te favorece, rojo = te perjudica.'}>
          <table className="w-full text-xs">
            <tbody>
              {corrs.map((c) => (
                <tr key={c.feature} className="border-t border-border/50 first:border-0">
                  <td className="py-1.5 text-gray-300">{c.feature}</td>
                  <td className={`text-right font-mono ${c.r > 0.3 ? 'text-emerald-400' : c.r < -0.3 ? 'text-red-400' : 'text-gray-400'}`}>
                    {c.r.toFixed(2)}
                  </td>
                  <td className="w-24 text-right text-[11px] text-gray-500">
                    {Math.abs(c.r) < 0.1 ? 'nula' : Math.abs(c.r) < 0.3 ? 'débil' : Math.abs(c.r) < 0.6 ? 'moderada' : 'fuerte'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3">
            <p className="text-[11px] font-medium text-gray-500 mb-1">CTA en descripción</p>
            <table className="w-full text-xs">
              <tbody>
                {ctaSplit.map((c) => (
                  <tr key={c.name} className="border-t border-border/50">
                    <td className="py-1 text-gray-300">{c.name}</td>
                    <td className="text-gray-400">{c.posts} videos</td>
                    <td className="text-right text-gray-200">{c.avgLikes.toLocaleString()} likes prom.</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* linguistic */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="Términos de la descripción (≥2 videos)" tip={'Palabras más frecuentes en tus descripciones (sin conectores) ordenadas por likes promedio de los videos que las usan.\n\nCómo leerla: los términos de arriba son tus temas ganadores — úsalos más. Si un tema recurrente está abajo, plantéate dejarlo o cambiar el enfoque.'}>
          <TermTable rows={terms} name="término" />
        </Card>
        <Card title="Hashtags (≥2 videos)" tip={'Hashtags ordenados por likes promedio de los videos donde aparecen (mínimo 2 videos para no dar falsos positivos).\n\nCómo leerla: prioriza los hashtags del top en nuevos videos; descarta los que arrastran el promedio hacia abajo.'}>
          <TermTable rows={tags.map((t) => ({ ...t, term: `#${t.term}` }))} name="hashtag" />
        </Card>
      </div>

      {/* deep analysis */}
      <Card title="Análisis profundo — transcript · comentarios" tip={'Carga datos pesados (transcripción, comentarios) video por video — solo se calcula al pulsar el botón.\n\nQué aporta: palabras/min mide ritmo de habla en los videos; palabras gancho muestra cómo abren los videos (primeros 3s de la transcripción).'}>
        {!deep && (
          <div className="flex items-center gap-3">
            <button
              onClick={loadDeep}
              disabled={deepLoading || posts.length === 0}
              className="px-3 py-1.5 rounded-md bg-accent text-white text-xs hover:bg-red-600 disabled:opacity-50"
            >
              {deepLoading ? `Cargando… ${deepProg}` : `Cargar análisis profundo (${posts.length} videos)`}
            </button>
            {deepLoading && (
              <Progress value={deepPct} label={`Descargando detalles ${deepProg}`} className="w-56" />
            )}
            {!deepLoading && deepProg && (
              <span className={`text-xs ${deepProg.startsWith('Error') ? 'text-red-400' : 'text-gray-500'}`}>{deepProg}</span>
            )}
            {!deepLoading && !deepProg && (
              <span className="text-[11px] text-gray-500">Lee transcripts y comentarios guardados.</span>
            )}
          </div>
        )}
        {deep && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <p className="text-[11px] font-medium text-gray-500">Videos</p>
              <p className="text-sm text-gray-200 mt-1">{deep.wpm != null ? `${deep.wpm} palabras/min` : '—'}</p>
              <p className="text-[11px] text-gray-500">{deep.hasTranscript} con transcript</p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-gray-500">Palabras gancho (primeros 3s)</p>
              <p className="text-sm text-gray-200 mt-1">{deep.hookWords.join(' · ') || '—'}</p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-gray-500">Comentarios</p>
              <p className="text-sm text-gray-200 mt-1">{deep.commentCount} scrapeados</p>
            </div>
          </div>
        )}
      </Card>

      {/* saved-mode leaderboard */}
      {savedMode && (
        <Card title="Leaderboard por canal (biblioteca)" tip={'Promedios por cada canal dueño de los videos que guardaste (aparecen todos, aunque no los analices como canal).\n\nCómo leerla: los canales del top son tu referencia — estudia qué hacen sus videos. Si guardaste mucho de un canal con promedio bajo, quizá guardas por gusto, no por estrategia.'}>
          <table className="w-full text-xs">
            <thead><tr className="text-left text-gray-500">
              <th className="py-1 font-normal">Canal</th><th className="font-normal">Videos</th>
              <th className="font-normal">Likes prom.</th><th className="font-normal">Comments prom.</th>
            </tr></thead>
            <tbody>
              {byOwner.map((o) => (
                <tr key={o.name} className="border-t border-border/50">
                  <td className="py-1 text-gray-200">{o.name}</td>
                  <td className="text-gray-400">{o.posts}</td>
                  <td className="text-gray-200">{o.avgLikes.toLocaleString()}</td>
                  <td className="text-gray-200">{o.avgComments.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* hits list */}
      <Card title="Videos que replicar — hits >1σ" tip={'Videos por encima de 1 desviación estándar sobre la media; en verde los >2σ (virales). z indica cuántas desviaciones están sobre el promedio.\n\nCómo leerla: esta es tu lista de oro. Abre cada video, mira su formato/título/descripción y extrae el patrón para replicarlo. Si la lista está vacía, ningún video destaca — sube el volumen o varía el formato.'}>
        <div className="space-y-1">
          {r.viral.map((p) => (
            <a key={p.id} href={p.url ?? '#'} target="_blank" rel="noreferrer"
              className="flex justify-between text-xs py-1 border-b border-border/40 hover:text-accent">
              <span className="text-gray-200 truncate max-w-[60%]">{(p.caption ?? '').slice(0, 80) || p.short_code}</span>
              <span className="text-emerald-400 font-mono shrink-0">
                z={(z => z.toFixed(1))(((p.likes_count ?? 0) - r.meanLikes) / (r.sdLikes || 1))} · {(p.likes_count ?? 0).toLocaleString()} <Heart size={11} className="inline -mt-0.5" aria-label="likes" />
              </span>
            </a>
          ))}
          {r.hits.filter((p) => !r.viral.includes(p)).map((p) => (
            <a key={p.id} href={p.url ?? '#'} target="_blank" rel="noreferrer"
              className="flex justify-between text-xs py-1 border-b border-border/40 hover:text-accent">
              <span className="text-gray-400 truncate max-w-[60%]">{(p.caption ?? '').slice(0, 80) || p.short_code}</span>
              <span className="text-gray-400 font-mono shrink-0">
                z={(((p.likes_count ?? 0) - r.meanLikes) / (r.sdLikes || 1)).toFixed(1)} · {(p.likes_count ?? 0).toLocaleString()} <Heart size={11} className="inline -mt-0.5" aria-label="likes" />
              </span>
            </a>
          ))}
          {r.hits.length === 0 && <p className="text-xs text-gray-500">Ningún video supera +1σ en el filtro.</p>}
        </div>
      </Card>
    </div>
  )
}
