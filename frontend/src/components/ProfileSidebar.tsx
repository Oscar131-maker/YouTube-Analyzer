import { useMemo, useState } from 'react'
import { BadgeCheck, Bookmark, MoreVertical, Plus, ScanSearch, ScrollText, Search, SlidersHorizontal, Trash2, X } from 'lucide-react'
import type { Profile } from '../types'

interface SmartFilters {
  language: string
  minPosts: string
  minFollowers: string
  recent: boolean
}

const EMPTY_SMART: SmartFilters = { language: '', minPosts: '', minFollowers: '', recent: false }
const RECENT_MS = 30 * 24 * 60 * 60 * 1000

const fmtCompact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n)

type SortKey = 'recent' | 'name' | 'posts' | 'followers'

const selectCls =
  'w-full rounded-md border border-border bg-raised px-2 py-1 text-[11px] text-gray-300 outline-none focus:border-accent'

export default function ProfileSidebar({
  profiles,
  active,
  onSelect,
  savedCount,
  onSelectSaved,
  onAddAccount,
  onDeleteProfile,
  logsActive,
  onSelectLogs,
}: {
  profiles: Profile[]
  active: string | null
  onSelect: (username: string) => void
  savedCount: number
  onSelectSaved: () => void
  onAddAccount: () => void
  onDeleteProfile: (username: string) => void
  logsActive: boolean
  onSelectLogs: () => void
}) {
  const [query, setQuery] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [smart, setSmart] = useState<SmartFilters>(EMPTY_SMART)
  const [sort, setSort] = useState<SortKey>('recent')
  const [menuFor, setMenuFor] = useState<string | null>(null)

  const languages = useMemo(
    () =>
      [...new Set(profiles.map((p) => p.language).filter((l): l is string => Boolean(l && l !== 'auto')))].sort(),
    [profiles],
  )

  const activeFilterCount =
    (smart.language ? 1 : 0) +
    (smart.minPosts ? 1 : 0) +
    (smart.minFollowers ? 1 : 0) +
    (smart.recent ? 1 : 0)

  const visible = useMemo(() => {
    let list = profiles
    const q = query.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (p) =>
          p.username.toLowerCase().includes(q) ||
          (p.full_name ?? '').toLowerCase().includes(q),
      )
    }
    if (smart.language) list = list.filter((p) => p.language === smart.language)
    const minPosts = parseInt(smart.minPosts, 10)
    if (!Number.isNaN(minPosts)) list = list.filter((p) => (p.stored_posts ?? 0) >= minPosts)
    const minFol = parseInt(smart.minFollowers, 10)
    if (!Number.isNaN(minFol)) list = list.filter((p) => (p.followers_count ?? 0) >= minFol)
    if (smart.recent) {
      const cutoff = Date.now() - RECENT_MS
      list = list.filter(
        (p) => p.newest_post_ts && new Date(p.newest_post_ts).getTime() >= cutoff,
      )
    }
    if (sort !== 'recent') {
      list = [...list].sort((a, b) => {
        if (sort === 'name') return a.username.localeCompare(b.username)
        if (sort === 'posts') return (b.stored_posts ?? 0) - (a.stored_posts ?? 0)
        return (b.followers_count ?? 0) - (a.followers_count ?? 0)
      })
    }
    return list
  }, [profiles, query, smart, sort])

  const set = (k: keyof SmartFilters, v: string | boolean) =>
    setSmart((s) => ({ ...s, [k]: v }))

  return (
    <aside className="w-64 shrink-0 border-r border-border bg-panel flex flex-col">
      <div className="flex items-center gap-3 px-4 py-4 border-b border-border">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent text-white shadow-lg shadow-accent/25">
          <ScanSearch size={18} strokeWidth={2} aria-hidden />
        </span>
        <div className="min-w-0">
          <h1 className="text-[15px] font-bold leading-tight text-white">YouTube Analyzer</h1>
          <p className="text-xs text-gray-500">Historial de canales</p>
        </div>
      </div>
      <nav aria-label="Historial" className="flex-1 overflow-y-auto py-2">
        <button
          onClick={onAddAccount}
          aria-current={active === null ? 'page' : undefined}
          className={`w-full text-left flex items-center gap-3 px-4 py-2.5 border-l-2 hover:bg-white/5 ${
            active === null ? 'bg-accent/10 border-l-accent' : 'border-l-transparent'
          }`}
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/15 text-accent ring-1 ring-accent/40">
            <Plus size={16} aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-white">Agregar nueva cuenta</span>
            <span className="block text-xs text-gray-500">Analizar un canal de YouTube</span>
          </span>
        </button>

        <button
          onClick={onSelectSaved}
          aria-current={active === '__saved__' ? 'page' : undefined}
          className={`w-full text-left flex items-center gap-3 px-4 py-2.5 border-l-2 hover:bg-white/5 ${
            active === '__saved__' ? 'bg-accent/10 border-l-accent' : 'border-l-transparent'
          }`}
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-raised text-accent ring-1 ring-border">
            <Bookmark size={16} aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-white">Videos guardados</span>
            <span className="block text-xs text-gray-500">
              {savedCount} {savedCount === 1 ? 'video suelto' : 'videos sueltos'}
            </span>
          </span>
        </button>

        <div className="px-4 pt-4 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-gray-500">Canales</p>
            <button
              onClick={() => setShowFilters((v) => !v)}
              aria-expanded={showFilters}
              title="Filtros inteligentes"
              className={`relative grid h-6 w-6 place-items-center rounded-md border transition-colors ${
                showFilters || activeFilterCount > 0
                  ? 'border-accent text-accent bg-accent/10'
                  : 'border-border text-gray-500 hover:text-gray-300'
              }`}
            >
              <SlidersHorizontal size={12} aria-hidden />
              {activeFilterCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 grid h-3.5 w-3.5 place-items-center rounded-full bg-accent text-[8px] font-bold text-white">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>

          <div className="relative">
            <Search
              size={13}
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar canal…"
              aria-label="Buscar canal"
              className="w-full rounded-md border border-border bg-raised pl-7 pr-7 py-1.5 text-xs text-gray-200 placeholder:text-gray-600 outline-none focus:border-accent"
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                aria-label="Limpiar búsqueda"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-500 hover:text-gray-300"
              >
                <X size={12} aria-hidden />
              </button>
            )}
          </div>

          {showFilters && (
            <div className="space-y-2 rounded-lg border border-border bg-raised/40 p-2.5">
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="mb-0.5 block text-[10px] font-medium text-gray-500">Idioma</span>
                  <select
                    value={smart.language}
                    onChange={(e) => set('language', e.target.value)}
                    className={selectCls}
                  >
                    <option value="">Todos</option>
                    {languages.map((l) => (
                      <option key={l} value={l}>
                        {l.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-0.5 block text-[10px] font-medium text-gray-500">Orden</span>
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value as SortKey)}
                    className={selectCls}
                  >
                    <option value="recent">Más reciente</option>
                    <option value="name">Nombre A–Z</option>
                    <option value="posts">Más videos</option>
                    <option value="followers">Más suscriptores</option>
                  </select>
                </label>
                <label className="block">
                  <span className="mb-0.5 block text-[10px] font-medium text-gray-500">Videos mín.</span>
                  <input
                    type="number"
                    min={0}
                    value={smart.minPosts}
                    onChange={(e) => set('minPosts', e.target.value)}
                    placeholder="0"
                    className={selectCls}
                  />
                </label>
                <label className="block">
                  <span className="mb-0.5 block text-[10px] font-medium text-gray-500">Suscriptores mín.</span>
                  <input
                    type="number"
                    min={0}
                    value={smart.minFollowers}
                    onChange={(e) => set('minFollowers', e.target.value)}
                    placeholder="0"
                    className={selectCls}
                  />
                </label>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-[11px] text-gray-300">
                <input
                  type="checkbox"
                  checked={smart.recent}
                  onChange={(e) => set('recent', e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-border bg-raised accent-accent"
                />
                Activa en los últimos 30 días
              </label>
              {activeFilterCount > 0 && (
                <button
                  onClick={() => setSmart(EMPTY_SMART)}
                  className="text-[10px] text-accent hover:underline"
                >
                  Limpiar filtros
                </button>
              )}
            </div>
          )}
        </div>

        {profiles.length === 0 && (
          <p className="px-4 py-3 text-xs text-gray-500">
            Aún no hay canales analizados. Agrega una URL arriba.
          </p>
        )}
        {profiles.length > 0 && visible.length === 0 && (
          <p className="px-4 py-3 text-xs text-gray-500">
            Ningún canal coincide con la búsqueda o los filtros.
          </p>
        )}
        {visible.map((p) => (
          <div key={p.username} className="group relative">
            <button
              onClick={() => onSelect(p.username)}
              aria-current={active === p.username ? 'page' : undefined}
              className={`w-full text-left flex items-center gap-3 px-4 py-2.5 pr-9 border-l-2 hover:bg-white/5 ${
                active === p.username ? 'bg-accent/10 border-l-accent' : 'border-l-transparent'
              }`}
            >
              {p.profile_pic_url ? (
                <img
                  src={p.profile_pic_url}
                  alt=""
                  className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-border"
                  loading="lazy"
                />
              ) : (
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-raised text-sm font-semibold text-gray-200 ring-1 ring-border font-display">
                  {p.username.charAt(0).toUpperCase()}
                </span>
              )}
              <span className="min-w-0">
                <span className="flex items-center gap-1 text-sm font-medium text-white">
                  <span className="truncate">@{p.username}</span>
                  {p.verified ? <BadgeCheck size={13} className="shrink-0 text-gray-400" aria-label="Canal verificado" /> : null}
                </span>
                {p.full_name && <span className="block truncate text-xs text-gray-400">{p.full_name}</span>}
                <span className="block text-xs text-gray-500">
                  {p.followers_count != null && `${fmtCompact(p.followers_count)} subs · `}
                  {p.stored_posts ?? 0} videos
                  {p.language && p.language !== 'auto' && ` · ${p.language.toUpperCase()}`}
                </span>
              </span>
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation()
                setMenuFor(menuFor === p.username ? null : p.username)
              }}
              aria-label={`Opciones de @${p.username}`}
              aria-haspopup="menu"
              aria-expanded={menuFor === p.username}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-gray-500 opacity-0 transition-opacity hover:bg-raised hover:text-white focus:opacity-100 group-hover:opacity-100"
            >
              <MoreVertical size={14} aria-hidden />
            </button>
            {menuFor === p.username && (
              <>
                <button
                  aria-hidden
                  tabIndex={-1}
                  className="fixed inset-0 z-30 cursor-default"
                  onClick={() => setMenuFor(null)}
                />
                <div
                  role="menu"
                  className="absolute right-2 top-9 z-40 w-48 rounded-lg border border-border bg-raised py-1 shadow-pop"
                >
                  <button
                    role="menuitem"
                    onClick={() => {
                      setMenuFor(null)
                      onDeleteProfile(p.username)
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-xs text-red-400 transition-colors hover:bg-red-500/10"
                  >
                    <Trash2 size={13} aria-hidden />
                    Eliminar canal
                  </button>
                </div>
              </>
            )}
          </div>
        ))}
      </nav>
      <div className="border-t border-border p-2">
        <button
          onClick={onSelectLogs}
          aria-current={logsActive ? 'page' : undefined}
          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
            logsActive
              ? 'bg-accent/10 text-white'
              : 'text-gray-400 hover:bg-white/5 hover:text-gray-200'
          }`}
        >
          <ScrollText size={16} className={logsActive ? 'text-accent' : ''} aria-hidden />
          Logs
          <span className="ml-auto text-[10px] text-gray-600">costos API</span>
        </button>
      </div>
    </aside>
  )
}
