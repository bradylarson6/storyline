import { useLayoutEffect, useMemo, useRef, useState } from 'react'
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
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!open || !dialog) {
      setQ('')
      return
    }
    const trigger = document.activeElement
    const previousOverflow = document.body.style.overflow
    dialog.showModal()
    inputRef.current?.focus({ preventScroll: true })
    document.body.style.overflow = 'hidden'
    return () => {
      dialog.close()
      document.body.style.overflow = previousOverflow
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [open])

  const hits = useAsync<SearchHit[]>(
    async () => (dq.trim().length < 2 ? [] : db.globalSearch(dq, 60, { comicsOnly: true })),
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
      case 'creator': nav(`/explore?creator=${h.slug}`); break
      case 'story_arc': nav(`/arc/${h.slug}`); break
      default: nav(`/explore?q=${encodeURIComponent(h.title)}`)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label="Search Storyline"
      onCancel={(event) => { event.preventDefault(); onClose() }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col overflow-hidden bg-bg text-ink open:flex backdrop:bg-black/65 md:inset-x-0 md:bottom-auto md:top-[calc(var(--safe-t)+1.5rem)] md:mx-auto md:h-auto md:max-h-[min(32rem,65dvh)] md:w-[calc(100%-3rem)] md:max-w-xl md:rounded-2xl md:border md:border-line-hi md:bg-elev md:shadow-lift"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 pb-3 pt-safe md:p-4">
        <div className="relative flex-1">
          <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-3" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search catalog"
            placeholder="Search comics, characters, creators…"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off" autoCorrect="off" spellCheck={false}
            className="focusable h-[52px] w-full rounded-xl border border-line-hi bg-surface pl-11 pr-9 text-[16px] text-ink placeholder:text-ink-3"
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

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(var(--safe-b)+16px)] md:pb-2">
        {dq.trim().length < 2 ? (
          <div className="px-4 py-5 md:px-5">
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
              <div>
                <p className="mb-2 text-sm text-ink-2">Try a title, issue number, or character.</p>
                <div className="flex flex-wrap gap-2">
                  {['Darth Vader', 'New Avengers 31', 'Anakin'].map((example) => (
                    <button
                      key={example} type="button" onClick={() => setQ(example)}
                      className="focusable min-h-11 rounded-lg border border-line-hi bg-surface px-3 text-sm text-ink hover:bg-surface-hi"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : q !== dq || hits.loading ? (
          <p role="status" className="px-5 py-5 text-sm text-ink-2">Searching…</p>
        ) : hits.error ? (
          <p className="px-6 py-10 text-center text-[13.5px] text-red-300">{hits.error}</p>
        ) : (hits.data?.length ?? 0) === 0 ? (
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
    </dialog>
  )
}
