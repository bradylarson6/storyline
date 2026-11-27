import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAsync, useDebounced } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import * as db from '@/lib/db'
import * as books from '@/lib/books'
import type { SearchHit } from '@/types/db'
import { SearchIcon, CloseIcon, SpinnerIcon } from './Icons'
import { Empty, useToast } from './ui'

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
  const toast = useToast()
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

  /* ---------------------- books, fetched on demand ---------------------- */
  // The comics catalog is pre-harvested because Metron needs credentials and
  // a 20/minute budget. Open Library needs neither, so there is no reason to
  // pre-load thousands of books nobody asked for: a title enters the catalog
  // when someone searches for it. Candidates are unverified and unstored --
  // the checks run on the one that gets picked.
  const [olOpen, setOlOpen] = useState(false)
  const [importing, setImporting] = useState<string | null>(null)

  const ol = useAsync<books.OpenLibraryCandidate[]>(
    async () => (olOpen && dq.trim().length >= 2 ? books.lookupOpenLibrary(dq) : []),
    [olOpen, dq],
  )

  useEffect(() => { setOlOpen(false) }, [dq])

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

  async function pickBook(c: books.OpenLibraryCandidate) {
    if (c.slug) { onClose(); nav(`/book/${c.slug}`); return }
    setImporting(c.workKey)
    try {
      const slug = await books.importBook(c.workKey)
      onClose()
      nav(`/book/${slug}`)
    } catch (e) {
      // A failed check is a refusal, not a glitch: a wrong ISBN would render
      // a stranger's book, so say which check said no rather than storing
      // the record anyway.
      toast.push(e instanceof Error ? e.message : 'Could not add that book', 'err')
    } finally {
      setImporting(null)
    }
  }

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
      case 'story_arc': nav(`/arc/${h.slug}`); break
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
          <div className="px-2 py-3 md:px-4">
            <Empty title="No matches" body={`Nothing in the catalog matches “${dq}”.`} />

            {/* ------------------- books from Open Library ------------------ */}
            <OpenLibrarySection
              open={olOpen}
              onOpen={() => setOlOpen(true)}
              loading={ol.loading}
              error={ol.error}
              results={ol.data ?? []}
              importing={importing}
              onPick={pickBook}
              localBookCount={grouped.get('book')?.length ?? 0}
            />
          </div>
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

            {/* ------------------- books from Open Library ------------------ */}
            <OpenLibrarySection
              open={olOpen}
              onOpen={() => setOlOpen(true)}
              loading={ol.loading}
              error={ol.error}
              results={ol.data ?? []}
              importing={importing}
              onPick={pickBook}
              localBookCount={grouped.get('book')?.length ?? 0}
            />
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Books we do not have yet.
 *
 * Shown as an explicit affordance rather than fired automatically on every
 * keystroke: Open Library asks anonymous clients for one request a second,
 * and a reader searching "darth vader" wants the comics, not a round trip to
 * a book provider. Verification happens when a candidate is picked, which is
 * why the row says what it is about to do.
 */
function OpenLibrarySection({
  open, onOpen, loading, error, results, importing, onPick, localBookCount,
}: {
  open: boolean
  onOpen: () => void
  loading: boolean
  error: string | null
  results: books.OpenLibraryCandidate[]
  importing: string | null
  onPick: (c: books.OpenLibraryCandidate) => void
  localBookCount: number
}) {
  if (!open) {
    return (
      <button
        type="button" onClick={onOpen}
        className="focusable flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px] text-ink-2 hover:bg-white/[0.05]"
      >
        <SearchIcon className="h-4 w-4 shrink-0 text-ink-3" />
        <span>
          {localBookCount ? 'Look for more books' : 'Look for books'} on Open Library
        </span>
      </button>
    )
  }

  return (
    <section className="mb-4">
      <p className="px-3 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-3">
        Books on Open Library
      </p>
      {loading ? (
        <p className="flex items-center gap-2 px-3 py-2 text-[13px] text-ink-3">
          <SpinnerIcon className="h-4 w-4" /> Searching Open Library…
        </p>
      ) : error ? (
        <p className="px-3 py-2 text-[13px] text-red-300">{error}</p>
      ) : results.length === 0 ? (
        <p className="px-3 py-2 text-[13px] text-ink-3">Open Library has nothing for that either.</p>
      ) : (
        <>
          {results.map((c) => (
            <button
              key={c.workKey} type="button"
              disabled={importing !== null}
              onClick={() => onPick(c)}
              className="focusable flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-white/[0.05] disabled:opacity-50"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-semibold text-ink">{c.title}</span>
                <span className="block truncate text-[12.5px] text-ink-3">
                  {c.author ?? 'Author unknown'}
                  {c.year ? ` · ${c.year}` : ''}
                  {c.slug ? ' · already in your catalog' : ''}
                </span>
              </span>
              {importing === c.workKey ? (
                <SpinnerIcon className="h-4 w-4 shrink-0 text-ink-3" />
              ) : null}
            </button>
          ))}
          <p className="px-3 pt-1.5 text-[11.5px] leading-relaxed text-ink-3">
            Picking one checks that its ISBN really resolves to that book and that the
            cover exists, then adds it. Open Library allows one request a second, so
            that takes ten seconds or so. A book failing either check is not added.
          </p>
        </>
      )}
    </section>
  )
}
