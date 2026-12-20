import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, matchPath, useLocation } from 'react-router-dom'
import {
  HomeIcon, CompassIcon, RouteIcon, LibraryIcon, SearchIcon, UserIcon,
} from './Icons'
import { useAuth } from '@/hooks/useAuth'
import { useAsync } from '@/hooks/useAsync'
import * as db from '@/lib/db'
import { SearchOverlay } from './SearchOverlay'

const NAV = [
  { to: '/', label: 'Home', Icon: HomeIcon, end: true },
  { to: '/explore', label: 'Explore', Icon: CompassIcon, end: false },
  { to: '/journeys', label: 'Journeys', Icon: RouteIcon, end: false },
  { to: '/library', label: 'Library', Icon: LibraryIcon, end: false },
]

function Wordmark({ className = '' }: { className?: string }) {
  return (
    <Link to="/" aria-label="Storyline home" className={`focusable -my-1.5 flex min-h-11 items-center gap-2 py-1.5 ${className}`}>
      <svg viewBox="0 0 24 24" className="h-6 w-6 shrink-0" aria-hidden>
        <path d="M4 17.5 10 5h2.6l-6 12.5z" fill="var(--accent)" />
        <path d="M10.5 17.5 16.5 5H19l-6 12.5z" fill="var(--accent)" opacity=".55" />
      </svg>
      <span className="text-[19px] font-extrabold tracking-tight">Storyline</span>
    </Link>
  )
}

/**
 * Phone: persistent bottom tab bar honouring env(safe-area-inset-bottom).
 * Tablet / desktop: a persistent left sidebar with pinned playlists — a real
 * layout for the larger canvas, not a stretched phone.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const loc = useLocation()
  const [searchOpen, setSearchOpen] = useState(false)
  const inLibrary = /^\/(?:playlist\/|library-preview(?:\/|$))/.test(loc.pathname)

  // Keep iPadOS input focus in the same user gesture that opens search.
  function openSearch() {
    flushSync(() => setSearchOpen(true))
  }

  // Global search is reachable from anywhere, including by keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && e.target === document.body)) {
        e.preventDefault()
        openSearch()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => { setSearchOpen(false) }, [loc.pathname])

  const pinned = useAsync(
    async () => (user ? (await db.listPlaylists()).filter((p) => p.pinned).slice(0, 8) : []),
    [user?.id],
  )

  return (
    <div className="min-h-dvh md:flex md:pl-[env(safe-area-inset-left)] md:pr-[env(safe-area-inset-right)]">
      {/* ---------------------------- sidebar (md+) ------------------------- */}
      <aside className="sticky top-0 hidden h-dvh w-24 shrink-0 flex-col border-r border-line bg-elev/50 px-2 pb-[calc(1.25rem+var(--safe-b))] pt-[calc(1.25rem+var(--safe-t))] md:flex lg:w-48 lg:px-3 xl:w-[232px]">
        <Wordmark className="mb-5 min-h-11 shrink-0 justify-center [&>span]:hidden lg:justify-start lg:px-2 lg:[&>span]:inline" />
        <button
          type="button"
          onClick={openSearch}
          className="focusable mb-4 flex min-h-11 w-full shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-line-hi bg-surface px-2 py-2 text-center text-[11px] lg:flex-row lg:justify-start lg:gap-2.5 lg:px-3 lg:text-left lg:text-[13.5px] text-ink-3 transition-colors hover:bg-surface-hi"
        >
          <SearchIcon className="h-[18px] w-[18px]" />
          <span className="lg:flex-1">Search</span>
          <kbd className="hidden xl:block rounded border border-line px-1.5 py-0.5 text-[10px] font-semibold text-ink-3">⌘K</kbd>
        </button>

        <nav aria-label="Main navigation" className="flex shrink-0 flex-col gap-1">
          {NAV.map(({ to, label, Icon, end }) => {
            const active = Boolean(matchPath({ path: to, end }, loc.pathname)) || (to === '/library' && inLibrary)
            return (
              <Link key={to} to={to} aria-current={active ? 'page' : undefined}
                className={`focusable flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold lg:min-h-11 lg:flex-row lg:justify-start lg:gap-3 lg:px-3 lg:text-sm transition-colors ${active ? 'shell-nav-active text-ink' : 'text-ink-2 hover:bg-white/[0.05] hover:text-ink'}`}>
                <Icon className="h-[21px] w-[21px]" />
                {label}
              </Link>
            )
          })}
        </nav>

        {pinned.data && pinned.data.length > 0 ? (
          <div className="mt-5 min-h-0 flex-1 overflow-y-auto lg:mt-7">
            <p className="px-1 pb-2 text-center text-[10px] lg:px-3 lg:text-left lg:text-[11px] font-bold uppercase tracking-wider text-ink-3">Pinned</p>
            <div className="flex flex-col gap-0.5">
              {pinned.data.map((p) => (
                <Link
                  key={p.id} to={`/playlist/${p.id}`} title={p.name}
                  className="focusable truncate rounded-lg px-1.5 py-2 text-[11px] lg:px-3 lg:text-[13px] text-ink-2 hover:bg-white/[0.05] hover:text-ink"
                >
                  {p.name}
                </Link>
              ))}
            </div>
          </div>
        ) : <div className="flex-1" />}

        <Link
          to={user ? '/settings' : '/signin'}
          className="focusable mt-3 flex min-h-12 shrink-0 flex-col items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] lg:min-h-11 lg:flex-row lg:justify-start lg:gap-3 lg:px-3 lg:text-[13.5px] font-medium text-ink-2 hover:bg-white/[0.05] hover:text-ink"
        >
          <UserIcon className="h-[19px] w-[19px]" />
          <span>{user ? 'Account' : 'Sign in'}</span>
        </Link>
      </aside>

      {/* ------------------------------ main ------------------------------- */}
      <div className="min-w-0 flex-1">
        {/* phone top bar */}
        <header className="glass sticky top-0 z-40 flex h-[calc(3.5rem+var(--safe-t))] items-center justify-between gap-2 border-b border-line px-4 pt-[var(--safe-t)] md:hidden">
          <Wordmark />
          <div className="flex items-center gap-0.5">
            <button
              type="button" aria-label="Search" onClick={openSearch}
              className="focusable grid h-10 w-10 place-items-center rounded-full text-ink-2 hover:bg-white/[0.07] hover:text-ink"
            >
              <SearchIcon />
            </button>
            <Link
              to="/settings" aria-label="Account"
              className="focusable grid h-10 w-10 place-items-center rounded-full text-ink-2 hover:bg-white/[0.07] hover:text-ink"
            >
              <UserIcon />
            </Link>
          </div>
        </header>

        <main className="pb-[calc(var(--safe-b)+72px)] md:pb-[calc(2.5rem+var(--safe-b))] md:pt-[var(--safe-t)]">{children}</main>
      </div>

      {/* --------------------------- bottom nav (phone) --------------------- */}
      <nav
        aria-label="Main navigation"
        className="glass fixed inset-x-0 bottom-0 z-50 border-t border-line md:hidden"
        style={{ paddingBottom: 'var(--safe-b)' }}
      >
        <div className="flex h-[58px] items-stretch">
          {NAV.map(({ to, label, Icon, end }) => {
            const active = Boolean(matchPath({ path: to, end }, loc.pathname)) || (to === '/library' && inLibrary)
            return (
              <Link key={to} to={to} aria-current={active ? 'page' : undefined}
                className={`focusable relative flex flex-1 flex-col items-center justify-center gap-[3px] transition-colors ${active ? 'shell-tab-active text-ink' : 'text-ink-2'}`}>
                <Icon className="h-[21px] w-[21px]" strokeWidth={active ? 2.2 : 1.8} />
                <span className="text-[10.5px] font-semibold tracking-tight">{label}</span>
              </Link>
            )
          })}
        </div>
      </nav>

      <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  )
}
