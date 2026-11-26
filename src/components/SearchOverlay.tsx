import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAsync, useDebounced } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import * as db from '@/lib/db'
import type { SearchHit } from '@/types/db'
import { SearchIcon, CloseIcon, SpinnerIcon } from './Icons'
import { Empty } from './ui'

const GROUPS: { kind: SearchHit['kind']; label: string }[] = [
  { kind: 'series', label: 'Series' },
  { kind: 'issue', label: 'Issues' },
  { kind: 'book', label: 'Books' },
  { kind: 'character', label: 'Characters' },
  { kind: 'creator', label: 'Creators' },
  { kind: 'story_arc', label: 'Story arcs' },
  { kind: 'playlist', label: 'Your playlists' },
]

/** Global search. Results are grouped by kind, ranked by the database. */
export function SearchOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('')
  const dq = useDebounced(q, 200)
  const nav = useNavigate()
  const { user } = useAuth()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setQ('')
      requestAnimationFrame(() => inputRef.current?.focus())
      const prev = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => { document.body.style.overflow = prev }
    }
  }, [open])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    if (open) document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const hits = useAsync<SearchHit[]>(
    async () => (dq.trim().length < 2 ? [] : db.globalSearch(dq, 60)),
    [dq],
  )

  const recents = useAsync(
    async () => (open && user ? db.listRecentSearches(6) : []),
    [open, user?.id],
  )

  const grouped = useMemo(() => {
    const m = new Map<string, SearchHit[]>()
    for (const h of hits.data ?? []) {
      const arr = m.get(h.kind) ?? []
      arr.push(h)
      m.set(h.kind, arr)
    }
    return m
  }, [hits.data])

  if (!open) return null

  const go = (h: SearchHit) => {
    if (user) void db.recordSearch(user.id, dq).catch(() => {})
    onClose()
    switch (h.kind) {
      case 'series': nav(`/series/${h.slug}`); break
      case 'character': nav(`/character/${h.slug}`); break
      case 'playlist': nav(`/playlist/${h.id}`); break
      case 'issue': nav(`/issue/${h.id}`); break
      case 'book': nav(`/book/${h.slug ?? h.id}`); break
      case 'creator': nav(`/explore?creator=${h.slug}`); break
      case 'story_arc': nav(`/explore?arc=${h.slug}`); break
      default: nav(`/explore?q=${encodeURIComponent(h.title)}`)
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-bg/95 backdrop-blur-xl animate-[fade_.14s_ease-out]">
      <div className="flex items-center gap-2 border-b border-line px-3 pt-safe md:px-6">
        <div className="relative flex-1">
          <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-3" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search comics, books, characters…"
            autoComplete="off" autoCorrect="off" spellCheck={false}
            className="focusable h-[52px] w-full rounded-xl bg-transparent pl-11 pr-3 text-[16px] text-ink placeholder:text-ink-3"
          />
          {hits.loading && dq.trim().length >= 2 ? (
            <SpinnerIcon className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          ) : null}
        </div>
        <button
          type="button" onClick={onClose}
          className="focusable grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-white/[0.07] hover:text-ink"
          aria-label="Close search"
        >
          <CloseIcon />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-[calc(var(--safe-b)+16px)]">
        {dq.trim().length < 2 ? (
          <div className="px-4 py-6 md:px-6">
            {recents.data && recents.data.length > 0 ? (
              <>
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-3">Recent</p>
                <div className="flex flex-wrap gap-2">
                  {recents.data.map((r) => (
                    <button
                      key={r.query} type="button" onClick={() => setQ(r.query)}
                      className="focusable rounded-full border border-line-hi bg-surface px-3 py-1.5 text-[13px] text-ink-2 hover:bg-surface-hi hover:text-ink"
                    >
                      {r.query}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p className="py-10 text-center text-[13.5px] text-ink-3">
                Search series, issues, characters, creators and your own playlists.
                <br />
                Try <span className="text-ink-2">“new avengers 31”</span> or{' '}
                <span className="text-ink-2">“anakin”</span>.
              </p>
            )}
          </div>
        ) : hits.error ? (
          <p className="px-6 py-10 text-center text-[13.5px] text-red-300">{hits.error}</p>
        ) : !hits.loading && (hits.data?.length ?? 0) === 0 ? (
          <Empty title="No matches" body={`Nothing in the catalog matches “${dq}”.`} />
        ) : (
          <div className="px-2 py-3 md:px-4">
            {GROUPS.map(({ kind, label }) => {
              const rows = grouped.get(kind)
              if (!rows?.length) return null
              return (
                <section key={kind} className="mb-4">
                  <p className="px-3 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-3">
                    {label}
                  </p>
                  {rows.slice(0, 8).map((h) => (
                    <button
                      key={`${h.kind}-${h.id}`} type="button" onClick={() => go(h)}
                      className="focusable flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-white/[0.05]"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14.5px] font-semibold text-ink">{h.title}</span>
                        {h.subtitle ? (
                          <span className="block truncate text-[12.5px] text-ink-3">{h.subtitle}</span>
                        ) : null}
                      </span>
                    </button>
                  ))}
                </section>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
