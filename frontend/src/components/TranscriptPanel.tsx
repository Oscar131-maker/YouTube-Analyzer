import { useRef, useState } from 'react'
import type { PostDetail } from '../types'

function fmtTime(s: number): string {
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${sec.toString().padStart(2, '0')}`
}

/** Timestamped transcript: click a line to seek the video and/or audio
 *  players (independently toggleable), plus copy with/without times. */
export default function TranscriptPanel({ post }: { post: PostDetail }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  // Only one player visible at a time — avoids confusing double playback
  const [player, setPlayer] = useState<'video' | 'audio' | 'none'>('none')
  const [activeSeg, setActiveSeg] = useState<number | null>(null)
  const [copied, setCopied] = useState('')
  const showVideo = player === 'video'
  const showAudio = player === 'audio'

  const tr = post.transcript
  if (!tr) return null
  const segs = tr.segments ?? []

  const copy = async (withTimes: boolean) => {
    const text = segs.length
      ? segs.map((s) => (withTimes ? `[${fmtTime(s.start)}] ${s.text}` : s.text)).join('\n')
      : tr.text
    await navigator.clipboard.writeText(text)
    setCopied(withTimes ? 'Copiado con tiempos' : 'Copiado')
    setTimeout(() => setCopied(''), 2000)
  }

  const seekTo = (t: number, idx: number) => {
    setActiveSeg(idx)
    if (player === 'video' && videoRef.current) {
      videoRef.current.currentTime = t
      videoRef.current.play()
    }
    if (player === 'audio' && audioRef.current) {
      audioRef.current.currentTime = t
      audioRef.current.play()
    }
    if (player === 'none') {
      // nothing visible — still move cursors for later toggling
      if (videoRef.current) videoRef.current.currentTime = t
      if (audioRef.current) audioRef.current.currentTime = t
    }
  }

  // Switching players pauses the outgoing one
  const togglePlayer = (next: 'video' | 'audio') => {
    const other = next === 'video' ? audioRef.current : videoRef.current
    if (other) other.pause()
    setPlayer((p) => (p === next ? 'none' : next))
  }

  return (
    <div className="grid lg:grid-cols-[1fr_minmax(280px,360px)] gap-4 items-start">
      {/* LEFT — transcript scrolls with the modal body */}
      <div className="min-w-0 rounded-md bg-panel border border-border p-4">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <p className="text-[11px] font-medium text-gray-500">
            {tr.engine} · {tr.language}
          </p>
          <span className="flex-1" />
          <button
            onClick={() => copy(false)}
            className="px-3 py-1.5 rounded-md text-xs border border-border text-gray-300 hover:border-accent"
          >
            Copiar texto
          </button>
          <button
            onClick={() => copy(true)}
            disabled={segs.length === 0}
            className="px-3 py-1.5 rounded-md text-xs border border-border text-gray-300 hover:border-accent disabled:opacity-40"
          >
            Copiar con tiempos
          </button>
          {copied && <span className="text-[11px] text-emerald-400">{copied}</span>}
        </div>
        {segs.length > 0 ? (
          <div className="space-y-0.5">
            {segs.map((s, i) => (
              <button
                key={i}
                onClick={() => seekTo(s.start, i)}
                className={`w-full text-left flex gap-3 px-2 py-1.5 rounded text-sm transition group ${
                  activeSeg === i ? 'bg-accent/15' : 'hover:bg-white/5'
                }`}
              >
                <span className="shrink-0 font-mono text-[11px] leading-6 text-sky-400 group-hover:text-sky-300">
                  {fmtTime(s.start)}
                </span>
                <span className="text-gray-200 leading-6">{s.text}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            <p className="whitespace-pre-wrap text-sm text-gray-200">{tr.text}</p>
            <p className="mt-3 text-[11px] text-gray-500">
              Esta transcripción no tiene timestamps (re-transcribe con whisper-1 para obtenerlos).
            </p>
          </>
        )}
      </div>

      {/* RIGHT — fixed column: toggles + players stay visible while scrolling */}
      <div className="lg:sticky lg:top-14 space-y-3">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => togglePlayer('video')}
            className={`px-3 py-1.5 rounded-md text-xs border transition ${
              showVideo ? 'border-accent text-white bg-accent/20' : 'border-border text-gray-400 hover:text-gray-200'
            }`}
          >
            {showVideo ? 'Ocultar video' : 'Mostrar video'}
          </button>
          <button
            onClick={() => togglePlayer('audio')}
            className={`px-3 py-1.5 rounded-md text-xs border transition ${
              showAudio ? 'border-accent text-white bg-accent/20' : 'border-border text-gray-400 hover:text-gray-200'
            }`}
          >
            {showAudio ? 'Ocultar audio' : 'Mostrar audio'}
          </button>
        </div>

        {(showVideo || showAudio) && (
          <div className="space-y-2 rounded-md bg-panel border border-border p-3">
            {showVideo &&
              (post.media.video ? (
                <video ref={videoRef} src={post.media.video} controls className="w-full rounded-md object-contain" />
              ) : (
                <p className="text-xs text-gray-500">Video no descargado — usa "Descargar media".</p>
              ))}
            {showAudio &&
              (post.audio_url ? (
                <audio ref={audioRef} src={post.audio_url} controls className="w-full h-8" />
              ) : (
                <p className="text-xs text-gray-500">Audio no disponible — extráelo en la pestaña "Audio".</p>
              ))}
          </div>
        )}

        {segs.length > 0 && (
          <p className="text-[11px] text-gray-500">
            Click en una línea para saltar al segundo exacto en el video/audio visibles.
          </p>
        )}
      </div>
    </div>
  )
}
