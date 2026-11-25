import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { supabase } from '@/lib/supabase'
import { Button, useToast } from '@/components/ui'

export default function Settings() {
  const { user } = useAuth()
  const nav = useNavigate()
  const toast = useToast()

  return (
    <div className="animate-rise mx-auto max-w-2xl px-4 pt-5 md:px-6 lg:px-8">
      <h1 className="text-[26px] font-extrabold tracking-tight">Account</h1>

      <section className="mt-6 rounded-xl border border-line bg-elev p-4">
        {user ? (
          <>
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-3">Signed in as</p>
            <p className="mt-1 break-all text-[15px] font-semibold">{user.email}</p>
            <div className="mt-4">
              <Button
                onClick={async () => {
                  await supabase.auth.signOut()
                  toast.push('Signed out')
                  nav('/')
                }}
              >
                Sign out
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[14px] text-ink-2">You are browsing signed out.</p>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-3">
              The catalog is public. A library, journeys and reading progress need an account.
            </p>
            <div className="mt-4">
              <Button variant="primary" onClick={() => nav('/signin')}>Sign in</Button>
            </div>
          </>
        )}
      </section>

      <section className="mt-5 rounded-xl border border-line bg-elev p-4">
        <h2 className="text-[13px] font-bold">About the data</h2>
        <p className="mt-2 text-[12.5px] leading-relaxed text-ink-3">
          Comic metadata comes from <a href="https://metron.cloud" target="_blank" rel="noreferrer noopener" className="text-ink-2 underline underline-offset-2">Metron</a>,
          a community-maintained database, with book covers from Open Library where a
          verified ISBN exists. Every record links to its source.
        </p>
        <p className="mt-2 text-[12.5px] leading-relaxed text-ink-3">
          Storyline shows no community ratings or review counts. There is no licensed
          source for them, so inventing them would be worse than leaving them out.
          Fields we could not verify read “Unknown” rather than being filled in.
        </p>
        <p className="mt-2 text-[12.5px] leading-relaxed text-ink-3">
          Storyline is a companion for organising reading. It is not a reader and hosts
          no comic or book content.
        </p>
      </section>
    </div>
  )
}
