import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, isConfigured } from '@/lib/supabase'
import { Button } from '@/components/ui'
import { MailIcon } from '@/components/Icons'

type Mode = 'password' | 'magic'

export default function Auth() {
  const [mode, setMode] = useState<Mode>('password')
  const [isSignUp, setIsSignUp] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!isConfigured) {
      setMsg({ tone: 'err', text: 'Supabase is not configured in this build.' })
      return
    }
    setBusy(true); setMsg(null)
    try {
      if (mode === 'magic') {
        const { error } = await supabase.auth.signInWithOtp({
          email,
          options: { emailRedirectTo: window.location.origin },
        })
        if (error) throw error
        setMsg({ tone: 'ok', text: `Check ${email} for a sign-in link.` })
      } else if (isSignUp) {
        const { data, error } = await supabase.auth.signUp({
          email, password,
          options: { emailRedirectTo: window.location.origin },
        })
        if (error) throw error

        // Supabase does NOT error when the email is already registered: that
        // would let anyone enumerate accounts. It signals it by returning a
        // user with an empty `identities` array, and sends no mail. Without
        // this check the page claims an account was created and sends you
        // looking for an email that will never arrive.
        if (data.user && (data.user.identities?.length ?? 0) === 0) {
          setIsSignUp(false)
          setMsg({
            tone: 'err',
            text: 'That email already has an account. Sign in below, or use a sign-in link.',
          })
        } else if (data.session) {
          // Confirmation is off for this project, so signing up signs you in.
          setMsg({ tone: 'ok', text: 'Account created.' })
        } else {
          setMsg({ tone: 'ok', text: `Account created. Check ${email} to confirm, then sign in.` })
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
      }
    } catch (err) {
      setMsg({ tone: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-dvh flex-col justify-center px-6 py-12">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[46vh]"
        style={{ background: 'radial-gradient(90% 100% at 50% 0%, rgba(224,59,65,.20), transparent 70%)' }}
      />
      <div className="relative mx-auto w-full max-w-[380px]">
        <div className="mb-9 text-center">
          <svg viewBox="0 0 24 24" className="mx-auto mb-4 h-10 w-10" aria-hidden>
            <path d="M4 17.5 10 5h2.6l-6 12.5z" fill="var(--accent)" />
            <path d="M10.5 17.5 16.5 5H19l-6 12.5z" fill="var(--accent)" opacity=".55" />
          </svg>
          <h1 className="text-[26px] font-extrabold tracking-tight">Storyline</h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-ink-3">
            Spend time reading, not figuring out what to read.
          </p>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-3">
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-ink-3">Email</span>
            <input
              type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
              autoComplete="email" inputMode="email" placeholder="you@example.com"
              className="focusable h-12 w-full rounded-xl border border-line-hi bg-surface px-3.5 text-[15px] text-ink placeholder:text-ink-3"
            />
          </label>

          {mode === 'password' ? (
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-ink-3">Password</span>
              <input
                type="password" required minLength={6} value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={isSignUp ? 'new-password' : 'current-password'}
                placeholder="At least 6 characters"
                className="focusable h-12 w-full rounded-xl border border-line-hi bg-surface px-3.5 text-[15px] text-ink placeholder:text-ink-3"
              />
            </label>
          ) : null}

          <Button type="submit" variant="primary" size="lg" busy={busy} className="mt-1 w-full">
            {mode === 'magic'
              ? <><MailIcon /> Send sign-in link</>
              : isSignUp ? 'Create account' : 'Sign in'}
          </Button>
        </form>

        {msg ? (
          <p className={`mt-4 rounded-xl border px-3.5 py-2.5 text-[13px] leading-relaxed ${
            msg.tone === 'ok'
              ? 'border-line-hi bg-surface text-ink-2'
              : 'border-red-500/30 bg-red-950/30 text-red-200'
          }`}>
            {msg.text}
          </p>
        ) : null}

        <div className="mt-5 flex flex-col items-center gap-0.5 text-[13px]">
          <button
            type="button"
            onClick={() => { setMode(mode === 'magic' ? 'password' : 'magic'); setMsg(null) }}
            className="focusable inline-flex min-h-11 items-center px-3 text-ink-2 hover:text-ink"
          >
            {mode === 'magic' ? 'Use a password instead' : 'Email me a sign-in link instead'}
          </button>
          {mode === 'password' ? (
            <button
              type="button" onClick={() => { setIsSignUp(!isSignUp); setMsg(null) }}
              className="focusable inline-flex min-h-11 items-center px-3 text-ink-3 hover:text-ink-2"
            >
              {isSignUp ? 'Already have an account? Sign in' : 'New here? Create an account'}
            </button>
          ) : null}
        </div>

        {import.meta.env.DEV ? (
          <Link to="/library-preview" className="focusable mx-auto mt-4 flex min-h-11 items-center justify-center text-center text-sm font-semibold text-ink underline">
            Try the Library preview
          </Link>
        ) : null}

        <p className="mt-9 text-center text-[12.5px] leading-relaxed text-ink-3">
          You can <Link to="/explore" className="text-ink-2 underline underline-offset-2 hover:text-ink">browse the catalog</Link> without
          an account. Signing in is only needed to save a library and track reading.
        </p>
      </div>
    </div>
  )
}
