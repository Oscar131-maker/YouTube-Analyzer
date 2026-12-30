import { Clapperboard, Heart, Image as ImageIcon, MessageCircle, Pin, Play, Radio, Zap } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Post } from '../types'

const TYPE_BADGE: Record<string, { label: string; cls: string; Icon: LucideIcon }> = {
  Video: { label: 'Video', cls: 'bg-red-600/85', Icon: Clapperboard },
  Short: { label: 'Short', cls: 'bg-purple-600/85', Icon: Zap },
  Stream: { label: 'Stream', cls: 'bg-blue-600/85', Icon: Radio },
}

function fmt(n: number | null | undefined): string {
  if (n == null || n < 0) return '—'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

function fmtDur(s: number): string {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.round(s % 60)
  const mm = String(m).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`
}

export default function PostCard({
  post,
  onOpen,
  delta,
}: {
  post: Post
  onOpen: () => void
  delta?: number | null   // % vs profile average; null/undefined = normal view
}) {
  const badge = TYPE_BADGE[post.type] ?? { label: post.type, cls: 'bg-gray-600/80', Icon: ImageIcon }
  const thumb = post.media.image ?? post.display_url
  const date = post.timestamp ? new Date(post.timestamp).toLocaleDateString() : ''
  const above = delta != null && delta >= 0
  const deltaBadge =
    delta != null ? `${delta >= 0 ? '+' : ''}${delta.toFixed(0)}%` : null

  return (
    <button
      onClick={onOpen}
      className={`group relative rounded-xl overflow-hidden border bg-panel text-left transition hover:shadow-pop ${
        delta == null
          ? 'border-border hover:border-accent/60'
          : above
            ? 'border-emerald-500/70 hover:border-emerald-400'
            : 'border-red-500/60 hover:border-red-400'
      }`}
    >
      <div className="aspect-video bg-black/40 relative">
        {thumb ? (
          <img src={thumb} alt="" loading="lazy" className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-gray-600 text-xs">
            sin media
          </div>
        )}
        <span className={`absolute top-2 left-2 inline-flex items-center gap-1 text-[11px] font-semibold text-white px-2 py-0.5 rounded-full backdrop-blur ${badge.cls}`}>
          <badge.Icon size={11} aria-hidden />
          {badge.label}
        </span>
        {deltaBadge && (
          <span
            className={`absolute top-2 right-2 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
              above ? 'bg-emerald-600/85 text-white' : 'bg-red-600/80 text-white'
            }`}
          >
            {deltaBadge}
          </span>
        )}
        {post.is_pinned === 1 && !deltaBadge && (
          <span className="absolute top-2 right-2 inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-600/85 text-white">
            <Pin size={11} aria-hidden /> Fijado
          </span>
        )}
        {post.video_duration != null && post.video_duration > 0 && (
          <span className="absolute bottom-2 right-2 text-[11px] font-medium px-1.5 py-0.5 rounded bg-black/75 text-white">
            {fmtDur(post.video_duration)}
          </span>
        )}
      </div>
      <div className="p-2.5">
        <div className="flex items-center gap-3 text-xs text-gray-400">
          <span className="inline-flex items-center gap-1"><Heart size={13} aria-label="Likes" /> {fmt(post.likes_count)}</span>
          <span className="inline-flex items-center gap-1"><MessageCircle size={13} aria-label="Comentarios" /> {fmt(post.comments_count)}</span>
          {post.video_play_count != null && (
            <span className="inline-flex items-center gap-1"><Play size={13} aria-label="Vistas" /> {fmt(post.video_play_count)}</span>
          )}
          <span className="ml-auto text-gray-500">{date}</span>
        </div>
        {post.caption && (
          <p className="mt-2 text-xs leading-relaxed text-gray-300 font-medium line-clamp-2">{post.caption}</p>
        )}
      </div>
    </button>
  )
}
