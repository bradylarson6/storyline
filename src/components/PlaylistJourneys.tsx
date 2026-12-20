import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cover, ProgressBar, Tag, Button } from '@/components/ui'
import {
  ChevronDown, CheckIcon, GripIcon, RouteIcon, TrashIcon,
} from '@/components/Icons'
import { pct, plural } from '@/lib/format'
import { useProgress } from '@/hooks/useProgress'
import * as db from '@/lib/db'
import type { PlaylistJourney } from '@/lib/db'
import type { Hydrated } from '@/components/JourneyOrder'

/**
 * The journeys inside a playlist: collapsed by default, expandable to the
 * issues, draggable into order, each with its own progress.
 *
 * A journey here is a REFERENCE. Reordering writes `playlist_journeys.position`
 * and nothing else; removing one deletes a membership row and leaves the
 * journey, its versions and every reading position alone. That is what lets the
 * same journey sit in two playlists without a second copy of anything.
 */

interface Props {
  playlistId: string
  userId: string
  journeys: PlaylistJourney[]
  /** Called after a reorder so the page can refresh positions. */
  onReorder: (journeyIds: string[]) => Promise<void>
  onDetach: (journeyId: string) => Promise<void>
  /** Called after any read/unread change inside a journey. */
  onProgressChanged: () => void
  editing: boolean
}

export function PlaylistJourneys({
  playlistId, userId, journeys, onReorder, onDetach, onProgressChanged, editing,
}: Props) {
  // Collapse state is per playlist and lives in the browser: it is a view
  // preference, not data, and a round trip per tap would be absurd.
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [local, setLocal] = useState<PlaylistJourney[] | null>(null)
  const effective = local ?? journeys

  const dragging = useRef<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const rows = useRef(new Map<string, HTMLLIElement>())

  // The server is the authority on order. Once the set of journeys changes,
  // any local order is stale and would hide the change.
  const idSet = useMemo(() => journeys.map((j) => j.journey_id).sort().join(','), [journeys])
  useEffect(() => { setLocal(null) }, [idSet])

  function moveTo(id: string, to: number) {
    const list = [...effective]
    const from = list.findIndex((j) => j.journey_id === id)
    if (from < 0 || to < 0 || to >= list.length || from === to) return
    const [row] = list.splice(from, 1)
    list.splice(to, 0, row)
    setLocal(list)
  }

  function commit() {
    if (!local) return
    const ids = local.map((j) => j.journey_id)
    onReorder(ids).catch(() => setLocal(null))
  }

  function onHandleDown(ev: React.PointerEvent<HTMLElement>, id: string) {
    ev.preventDefault()
    dragging.current = id
    setDragId(id)
    try { ev.currentTarget.setPointerCapture(ev.pointerId) } catch { /* optional */ }
  }

  function onHandleMove(ev: React.PointerEvent<HTMLElement>) {
    const id = dragging.current
    if (!id) return
    ev.preventDefault()
    const at = effective.findIndex((j) => j.journey_id === id)
    if (at < 0) return
    // Compare against the NEIGHBOUR's midpoint, one step at a time: testing
    // every row makes a list of unequal heights oscillate once two rows swap.
    const mid = (i: number) => {
      const el = rows.current.get(effective[i].journey_id)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return r.top + r.height / 2
    }
    const up = at > 0 ? mid(at - 1) : null
    if (up !== null && ev.clientY < up) { moveTo(id, at - 1); return }
    const down = at < effective.length - 1 ? mid(at + 1) : null
    if (down !== null && ev.clientY > down) moveTo(id, at + 1)
  }

  function endDrag() {
    const was = dragging.current
    dragging.current = null
    setDragId(null)
    if (was) commit()
  }

  function onHandleKey(ev: React.KeyboardEvent<HTMLElement>, id: string) {
    const dir = ev.key === 'ArrowUp' ? -1 : ev.key === 'ArrowDown' ? 1 : 0
    if (!dir) return
    ev.preventDefault()
    const at = effective.findIndex((j) => j.journey_id === id)
    const to = at + dir
    if (at < 0 || to < 0 || to >= effective.length) return
    const list = [...effective]
    const [row] = list.splice(at, 1)
    list.splice(to, 0, row)
    setLocal(list)
    onReorder(list.map((j) => j.journey_id)).catch(() => setLocal(null))
  }

  return (
    <ul className={`flex flex-col gap-2 ${dragId ? 'select-none' : ''}`}>
      {effective.map((journey, index) => {
        const isOpen = open[journey.journey_id] ?? false
        const complete = journey.trackable > 0 && journey.done === journey.trackable
        return (
          <li
            key={journey.journey_id}
            ref={(el) => { if (el) rows.current.set(journey.journey_id, el); else rows.current.delete(journey.journey_id) }}
            className={`overflow-hidden rounded-xl border bg-elev transition-colors ${
              dragId === journey.journey_id
                ? 'border-accent/70 bg-accent/10 shadow-lift'
                : 'border-line hover:border-line-hi'
            }`}
          >
            <div className="flex items-center gap-1 px-1.5 py-1.5 sm:gap-2 sm:px-2.5">
              <span
                role="button"
                tabIndex={0}
                onPointerDown={(ev) => onHandleDown(ev, journey.journey_id)}
                onPointerMove={onHandleMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onKeyDown={(ev) => onHandleKey(ev, journey.journey_id)}
                aria-label={`Reorder ${journey.title}. Use arrow up and arrow down to move it.`}
                title="Drag, or use the arrow keys, to reorder"
                className="focusable grid h-11 w-7 shrink-0 cursor-grab touch-none place-items-center rounded-md text-ink-3 active:cursor-grabbing"
              >
                <GripIcon className="h-4 w-4" />
              </span>

              <button
                type="button"
                onClick={() => setOpen((o) => ({ ...o, [journey.journey_id]: !isOpen }))}
                aria-expanded={isOpen}
                className="focusable flex min-h-[60px] min-w-0 flex-1 items-center gap-2 rounded-lg py-1 pr-1 text-left hover:bg-white/[0.04] sm:gap-3"
              >
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-ink-2 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`}
                />
                <span className="w-9 shrink-0 sm:w-11">
                  <Cover src={journey.cover_url} title={journey.title} slug={journey.journey_id}
                    className="!rounded-md" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <RouteIcon className="h-3.5 w-3.5 shrink-0 text-ink-3" />
                    <span className="min-w-0 truncate text-[10.5px] font-semibold uppercase tracking-wide text-ink-3">
                      Journey {index + 1}
                    </span>
                  </span>
                  <span className="mt-0.5 block line-clamp-2 text-[14px] font-semibold leading-tight text-ink">
                    {journey.title}
                  </span>
                  <span className="mt-1.5 flex items-center gap-2">
                    <ProgressBar
                      value={journey.trackable ? pct(journey.done, journey.trackable) : 0}
                      className="max-w-[140px] flex-1"
                    />
                    <span className="shrink-0 text-[11px] tnum text-ink-3">
                      {journey.trackable
                        ? `${journey.done}/${journey.trackable}`
                        : plural(journey.entry_count, 'entry', 'entries')}
                    </span>
                  </span>
                </span>
              </button>

              {editing ? (
                <button
                  type="button"
                  onClick={() => { void onDetach(journey.journey_id) }}
                  aria-label={`Remove ${journey.title} from this playlist`}
                  className="focusable grid h-11 w-11 shrink-0 place-items-center rounded-lg text-ink-3 hover:text-red-200"
                >
                  <TrashIcon className="h-4 w-4" />
                </button>
              ) : complete ? (
                <span className="shrink-0 pr-1"><Tag className="!text-done">Read</Tag></span>
              ) : null}
            </div>

            {isOpen ? (
              <JourneyEntries
                journey={journey}
                playlistId={playlistId}
                userId={userId}
                onProgressChanged={onProgressChanged}
              />
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

/* ------------------------------------------------------------------ */
/* One expanded journey                                               */
/* ------------------------------------------------------------------ */

/**
 * Loaded only when a journey is expanded.
 *
 * A playlist of twelve journeys is a few hundred issues; fetching every one of
 * them to render twelve collapsed rows would be exactly the "never load the
 * whole catalog" mistake at a smaller scale. The counts in the collapsed row
 * come from one aggregate query instead.
 */
function JourneyEntries({
  journey, playlistId, userId, onProgressChanged,
}: { journey: PlaylistJourney; playlistId: string; userId: string; onProgressChanged: () => void }) {
  const [entries, setEntries] = useState<db.JourneyEntryRow[] | null>(null)
  const [hydrated, setHydrated] = useState<Hydrated | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    const versionId = journey.version_id
    if (!versionId) { setEntries([]); return }
    setError(null)
    void (async () => {
      try {
        const rows = await db.getJourneyEntries(versionId)
        if (!alive) return
        setEntries(rows)
        const units = await db.hydrateEntries(rows)
        if (alive) setHydrated(units)
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => { alive = false }
  }, [journey.version_id, playlistId])

  const issueIds = useMemo(
    () => (entries ?? []).map((e) => e.issue_id).filter(Boolean) as string[],
    [entries],
  )
  const bookIds = useMemo(
    () => (entries ?? []).map((e) => e.book_id).filter(Boolean) as string[],
    [entries],
  )
  // reading_progress is the single source of truth, so this reads the same rows
  // the journey page and the series page read -- no second copy to keep in step.
  const prog = useProgress(userId || null, issueIds, bookIds)
  const done = [...issueIds, ...bookIds].filter((id) => prog.isDone(id)).length
  const allDone = issueIds.length + bookIds.length > 0 && done === issueIds.length + bookIds.length

  async function toggle(entry: db.JourneyEntryRow) {
    const id = entry.issue_id ?? entry.book_id
    if (!id) return
    try {
      await prog.toggle(id, entry.issue_id ? 'issue' : 'book')
      onProgressChanged()
    } catch { /* the hook reverts its own optimistic update */ }
  }

  async function markAll(status: 'completed' | 'unread') {
    if (!issueIds.length) return
    setBusy(true)
    try {
      await prog.setMany(issueIds, status)
      onProgressChanged()
    } catch { /* reverted by the hook */ } finally { setBusy(false) }
  }

  if (error) {
    return <p className="border-t border-line px-4 py-3 text-[12.5px] text-red-200">{error}</p>
  }
  if (!entries) {
    return (
      <div className="flex flex-col gap-1.5 border-t border-line px-3 py-3">
        {Array.from({ length: 3 }).map((_, i) => <div key={i} className="skeleton h-9 rounded-lg" />)}
      </div>
    )
  }
  if (entries.length === 0) {
    return (
      <p className="border-t border-line px-4 py-3 text-[12.5px] text-ink-3">
        This journey has no entries yet.{' '}
        <Link to={`/journeys/${journey.slug}`} className="focusable font-semibold text-accent underline">
          Open it to add some
        </Link>.
      </p>
    )
  }

  return (
    <div className="border-t border-line bg-bg/35">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Link
          to={`/journeys/${journey.slug}`}
          className="focusable inline-flex min-h-9 items-center rounded-lg px-2 text-[12.5px] font-semibold text-accent hover:bg-white/[0.05]"
        >
          Open journey
        </Link>
        {issueIds.length > 0 ? (
          <Button size="sm" busy={busy} onClick={() => markAll(allDone ? 'unread' : 'completed')}>
            {allDone ? 'Mark unread' : 'Mark all read'}
          </Button>
        ) : null}
      </div>
      <ol className="divide-y divide-line px-3 pb-2">
        {entries.map((entry, i) => {
          const issue = entry.issue_id ? hydrated?.issues.get(entry.issue_id) : null
          const series = entry.series_id ? hydrated?.series.get(entry.series_id) : null
          const parent = issue?.series_id ? hydrated?.series.get(issue.series_id as string) : null
          const label = issue
            ? `${issue.series_name as string}${parent?.volume_year ? ` (${parent.volume_year as number})` : ''}`
            : ((series?.name as string) ?? 'Unknown entry')
          const id = entry.issue_id ?? entry.book_id
          const isDone = id ? prog.isDone(id) : false
          const to = entry.issue_id ? `/issue/${entry.issue_id}`
            : series ? `/series/${series.slug as string}` : '#'

          return (
            <li key={entry.id} className="flex min-h-12 items-center gap-2 py-1">
              <span className="w-5 shrink-0 text-right text-[11px] font-bold tnum text-ink-3">{i + 1}</span>
              {id ? (
                <button
                  type="button"
                  onClick={() => toggle(entry)}
                  aria-pressed={isDone}
                  aria-label={isDone ? `Mark ${label} unread` : `Mark ${label} read`}
                  className={`focusable grid h-9 w-9 shrink-0 place-items-center rounded-lg border ${
                    isDone ? 'border-done bg-done text-black' : 'border-line-hi text-transparent hover:border-ink-3'
                  }`}
                >
                  <CheckIcon className="h-3.5 w-3.5" strokeWidth={3} />
                </button>
              ) : <span className="w-9 shrink-0" />}
              <Link to={to} className="focusable min-w-0 flex-1 py-1.5">
                <span className={`block truncate text-[13px] ${isDone ? 'text-ink-3 line-through' : 'text-ink-2'}`}>
                  {label}
                  {issue?.number ? <span className="text-ink-3"> #{issue.number as string}</span> : null}
                </span>
                {entry.note ? <span className="block truncate text-[11px] text-ink-3">{entry.note}</span> : null}
              </Link>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
