import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { BadgeCheck, BarChart3, Bookmark, CalendarClock, Eye, MapPin, RefreshCw, StickyNote, Telescope, ThumbsUp, Users, Video } from 'lucide-react'
import { api, pollJob } from './api'
import ProfileSidebar from './components/ProfileSidebar'
import ScrapeForm from './components/ScrapeForm'
import PostCard from './components/PostCard'
import PostModal from './components/PostModal'
import LogPanel from './components/LogPanel'
import NotesModal from './components/NotesModal'
import RefreshMenu from './components/RefreshMenu'
import SavePostsForm from './components/SavePostsForm'
import ReportView from './components/ReportView'
import LogsView from './components/LogsView'
import Progress from './components/Progress'
import FilterBar, { EMPTY_FILTERS, applyFilters, sortPosts } from './components/FilterBar'
import { useToast } from './components/Toast'
import { useConfirm } from './components/ConfirmDialog'
import type { Post, Profile } from './types'

const SAVED = '__saved__'

export default function App() {
  const toast = useToast()
  const confirmDialog = useConfirm()
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [posts, setPosts] = useState<Post[]>([])
  const [openPost, setOpenPost] = useState<string | null>(null)
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [showNotes, setShowNotes] = useState(false)
  const [compare, setCompare] = useState(false)
  const [savedCount, setSavedCount] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshProg, setRefreshProg] = useState<number | null>(null)
  const [loadingPosts, setLoadingPosts] = useState(false)
  const [reportMode, setReportMode] = useState(false)
  const [logsMode, setLogsMode] = useState(false)

  const refreshProfiles = useCallback(async () => {
    try {
      setProfiles(await api.profiles())
    } catch (e) {
      console.warn('No se pudo cargar /api/profiles (¿backend abajo?):', e)
    }
  }, [])

  const selectProfile = useCallback(async (username: string) => {
    setActive(username)
    setReportMode(false)
    setLogsMode(false)
    setLoadingPosts(true)
    try {
      setPosts(await api.posts(username))
    } finally {
      setLoadingPosts(false)
    }
  }, [])

  const selectSaved = useCallback(async () => {
    setActive(SAVED)
    setReportMode(false)
    setLogsMode(false)
    setLoadingPosts(true)
    try {
      const list = await api.savedPosts()
      setPosts(list)
      setSavedCount(list.length)
    } finally {
      setLoadingPosts(false)
    }
  }, [])

  useEffect(() => {
    refreshProfiles()
    api.savedPosts().then((l) => setSavedCount(l.length)).catch(() => {})
  }, [refreshProfiles])

  const refreshAllSaved = async () => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshProg(null)
    try {
      const { job_id } = await api.refreshSavedPosts()
      await pollJob(job_id, (j) =>
        setRefreshProg(j.progress && j.progress > 0 ? j.progress : null))
      await selectSaved()
    } catch {
      /* logged in LogPanel */    } finally {
      setRefreshing(false)
      setRefreshProg(null)
    }
  }

  const onScrapeDone = async (username: string) => {
    await refreshProfiles()
    await selectProfile(username)
  }

  const deleteProfile = useCallback(async (username: string) => {
    const prof = profiles.find((p) => p.username === username)
    const n = prof?.stored_posts ?? 0
    if (!(await confirmDialog({
      title: `Eliminar @${username}`,
      message: `Se eliminarán ${n} videos de la base de datos.\nEsta acción no se puede deshacer.`,
      confirmLabel: 'Eliminar',
      danger: true,
    }))) return
    try {
      await api.deleteProfile(username)
      await refreshProfiles()
      if (active === username) {
        setActive(null)
        setPosts([])
        setOpenPost(null)
      }
      toast.success(`@${username} eliminado de la biblioteca`)
    } catch (e) {
      toast.error(`No se pudo eliminar @${username}: ${(e as Error).message}`)
    }
  }, [profiles, active, refreshProfiles, confirmDialog, toast])

  const filtered = sortPosts(applyFilters(posts, filters), filters.sort)
  const activeProfile = profiles.find((p) => p.username === active) ?? null

  // Engagement sorting hint: show avg for quick "what works" scan
  const avgLikes =
    posts.length > 0
      ? Math.round(posts.reduce((s, p) => s + (p.likes_count ?? 0), 0) / posts.length)
      : 0

  return (
    <div className="flex h-full">
      <ProfileSidebar
        profiles={profiles}
        active={active}
        onSelect={selectProfile}
        savedCount={savedCount}
        onSelectSaved={selectSaved}
        onAddAccount={() => {
          setActive(null)
          setPosts([])
          setOpenPost(null)
          setReportMode(false)
          setLogsMode(false)
        }}
        onDeleteProfile={deleteProfile}
        logsActive={logsMode}
        onSelectLogs={() => {
          setLogsMode(true)
          setOpenPost(null)
        }}
      />

      <main className="flex-1 flex flex-col overflow-hidden">
        {logsMode ? (
          <LogsView
            onOpenPost={(id) => setOpenPost(id)}
            onClose={() => setLogsMode(false)}
          />
        ) : (
        <>
        {active !== SAVED && (
          <div className="p-4 border-b border-border bg-panel/50">
            <ScrapeForm onDone={onScrapeDone} />
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4">
          {!active ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 text-center text-gray-500 text-sm">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-raised text-gray-400 ring-1 ring-border">
                <Telescope size={22} aria-hidden />
              </span>
              <p className="max-w-xs">Analiza un canal con la URL de arriba o elige uno del historial.</p>
            </div>
          ) : (
            <>
              {(() => {
                const stat = (icon: ReactNode, label: string, value: string | null) =>
                  value == null ? null : (
                    <div key={label} className="flex items-center gap-2.5 rounded-xl border border-border bg-raised/60 px-3 py-2">
                      <span className="text-gray-500" aria-hidden>{icon}</span>
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase tracking-wide text-gray-500">{label}</div>
                        <div className="truncate text-sm font-medium text-gray-200">{value}</div>
                      </div>
                    </div>
                  )
                const fmtDate = (ts: string | number | null | undefined) =>
                  ts ? new Date(ts).toLocaleDateString() : null
                const stats = active === SAVED
                  ? [
                      stat(<Video size={15} />, 'Guardados', `${posts.length}`),
                      stat(<ThumbsUp size={15} />, 'Likes prom.', avgLikes.toLocaleString()),
                    ]
                  : [
                      stat(<Video size={15} />, 'Analizados', `${posts.length}`),
                      stat(<ThumbsUp size={15} />, 'Likes prom.', avgLikes.toLocaleString()),
                      stat(<Users size={15} />, 'Suscriptores',
                        activeProfile?.followers_count != null ? activeProfile.followers_count.toLocaleString() : null),
                      stat(<Video size={15} />, 'Videos en canal',
                        activeProfile?.posts_count != null ? activeProfile.posts_count.toLocaleString() : null),
                      stat(<Eye size={15} />, 'Vistas totales',
                        activeProfile?.total_views != null ? activeProfile.total_views.toLocaleString() : null),
                      stat(<MapPin size={15} />, 'Ubicación', activeProfile?.location ?? null),
                      stat(<CalendarClock size={15} />, 'Último video', fmtDate(activeProfile?.newest_post_ts)),
                      stat(<RefreshCw size={15} />, 'Último scrape', fmtDate(activeProfile?.scraped_at)),
                    ]
                return (
                  <div className="mb-4 rounded-2xl border border-border bg-panel/60 p-4">
                    <div className="flex items-center gap-3">
                      {active === SAVED ? (
                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-raised text-accent ring-1 ring-border">
                          <Bookmark size={18} aria-hidden />
                        </span>
                      ) : activeProfile?.profile_pic_url ? (
                        <img
                          src={activeProfile.profile_pic_url}
                          alt=""
                          className="h-11 w-11 shrink-0 rounded-full object-cover ring-1 ring-border"
                        />
                      ) : null}
                      <div className="min-w-0">
                        <h2 className="flex items-center gap-1.5 text-lg font-semibold leading-tight text-white">
                          <span className="truncate">{active === SAVED ? 'Videos guardados' : `@${active}`}</span>
                          {activeProfile?.verified ? (
                            <BadgeCheck size={16} className="shrink-0 text-gray-400" aria-label="Canal verificado" />
                          ) : null}
                        </h2>
                        {active !== SAVED && activeProfile?.followers_count != null && (
                          <p className="text-xs text-gray-500">
                            {activeProfile.followers_count.toLocaleString()} suscriptores
                            {activeProfile.joined_date ? ` · desde ${activeProfile.joined_date}` : ''}
                          </p>
                        )}
                      </div>
                      <div className="ml-auto flex shrink-0 items-center gap-2">
                        {activeProfile && (
                          <RefreshMenu
                            profile={activeProfile}
                            onDone={() => selectProfile(active)}
                          />
                        )}
                        <button
                          onClick={() => setReportMode((v) => !v)}
                          disabled={posts.length === 0 && !reportMode}
                          className={`px-3 py-1 rounded-full text-xs border ${
                            reportMode
                              ? 'border-accent text-white bg-accent/20'
                              : 'border-border text-gray-300 hover:border-accent'
                          } disabled:opacity-50`}
                        >
                          <BarChart3 size={13} aria-hidden /> Reporte
                        </button>
                        {active === SAVED ? (
                          <>
                            <button
                              onClick={refreshAllSaved}
                              disabled={refreshing || posts.length === 0}
                              className="px-3 py-1 rounded-full text-xs border border-border text-gray-300 hover:border-accent disabled:opacity-50"
                            >
                              <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} aria-hidden />
                              {refreshing ? 'Actualizando…' : `Actualizar todo (${posts.length})`}
                            </button>
                            {refreshing && <Progress value={refreshProg} className="w-28" />}
                          </>
                        ) : (
                          <button
                            onClick={() => setShowNotes(true)}
                            className="px-3 py-1 rounded-full text-xs border border-border text-gray-300 hover:border-accent"
                          >
                            <StickyNote size={13} aria-hidden /> Ver notas
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
                      {stats}
                    </div>
                  </div>
                )
              })()}
              {active === SAVED && (
                <div className="mb-4">
                  <SavePostsForm onDone={selectSaved} />
                </div>
              )}
              <div className="mb-4">
                <FilterBar
                  filters={filters}
                  onChange={setFilters}
                  matchCount={filtered.length}
                  posts={posts}
                  compare={compare}
                  onCompare={setCompare}
                />
              </div>
              {reportMode ? (
                <ReportView
                  posts={filtered}
                  title={active === SAVED ? 'Videos guardados' : `@${active}`}
                  followers={activeProfile?.followers_count ?? null}
                  savedMode={active === SAVED}
                  onClose={() => setReportMode(false)}
                />
              ) : loadingPosts ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                {Array.from({ length: 10 }).map((_, i) => (
                  <div key={i} className="aspect-video animate-pulse rounded-xl border border-border bg-panel" />
                ))}
              </div>
              ) : (
              <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                {filtered.map((p) => (
                  <PostCard
                    key={p.id}
                    post={p}
                    onOpen={() => setOpenPost(p.id)}
                    delta={
                      compare && avgLikes > 0
                        ? (((p.likes_count ?? 0) - avgLikes) / avgLikes) * 100
                        : null
                    }
                  />
                ))}
              </div>
              {filtered.length === 0 && (
                <p className="text-sm text-gray-500">Ningún video coincide con los filtros.</p>
              )}
              </>
              )}
            </>
          )}
        </div>
        </>
        )}
      </main>

      {openPost && (
        <PostModal
          postId={openPost}
          onClose={() => setOpenPost(null)}
          onDeleted={active === SAVED ? selectSaved : undefined}
        />
      )}
      {showNotes && active && (
        <NotesModal
          username={active}
          onOpenPost={(id) => setOpenPost(id)}
          onClose={() => setShowNotes(false)}
        />
      )}
      <LogPanel />
    </div>
  )
}
