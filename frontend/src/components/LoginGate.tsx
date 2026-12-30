import { useCallback, useEffect, useState } from 'react'
import { BarChart3, Loader2, Lock } from 'lucide-react'
import { api } from '../api'

type AuthState = 'loading' | 'open' | 'login' | 'ok'

export default function LoginGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>('loading')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const check = useCallback(async () => {
    try {
      const r = await api.authCheck()
      setState(!r.required ? 'open' : r.authenticated ? 'ok' : 'login')
    } catch {
      setState('open') // backend down → render anyway, API calls will warn
    }
  }, [])

  useEffect(() => {
    check()
    const kick = () => setState('login')
    window.addEventListener('ia:unauthorized', kick)
    return () => window.removeEventListener('ia:unauthorized', kick)
  }, [check])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api.login(username.trim(), password)
      setPassword('')
      setState('ok')
    } catch (err) {
      setError((err as Error).message || 'No se pudo iniciar sesión')
    } finally {
      setBusy(false)
    }
  }

  if (state === 'loading') {
    return (
      <div className="h-full flex items-center justify-center text-gray-500">
        <Loader2 size={22} className="animate-spin" aria-hidden />
      </div>
    )
  }

  if (state === 'open' || state === 'ok') {
    return <>{children}</>
  }

  return (
    <div className="h-full flex items-center justify-center bg-bg px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-border bg-panel p-8 shadow-xl"
      >
        <div className="flex flex-col items-center gap-2 mb-7">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-accent/15 text-accent ring-1 ring-accent/30">
            <Lock size={20} aria-hidden />
          </span>
          <h1 className="text-lg font-semibold text-white inline-flex items-center gap-2">
            <BarChart3 size={18} className="text-accent" aria-hidden /> YT Analyzer
          </h1>
          <p className="text-xs text-gray-500">Inicia sesión para continuar</p>
        </div>

        <label className="block text-xs text-gray-400 mb-1.5" htmlFor="u">Usuario</label>
        <input
          id="u"
          autoFocus
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="w-full mb-4 rounded-lg border border-border bg-raised px-3 py-2 text-sm text-white outline-none focus:border-accent"
          required
        />

        <label className="block text-xs text-gray-400 mb-1.5" htmlFor="p">Contraseña</label>
        <input
          id="p"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full mb-5 rounded-lg border border-border bg-raised px-3 py-2 text-sm text-white outline-none focus:border-accent"
          required
        />

        {error && (
          <p className="mb-4 text-xs text-red-400 text-center">{error}</p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-accent py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50 inline-flex items-center justify-center gap-2"
        >
          {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}
          {busy ? 'Verificando…' : 'Entrar'}
        </button>
      </form>
    </div>
  )
}
