import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cover, ProgressBar, Tag } from '@/components/ui'
import { ChevronIcon, ChevronDown, CheckIcon, TrashIcon } from '@/components/Icons'
import { plural } from '@/lib/format'
import type { JourneyEntryRow } from '@/lib/db'

type Row = Record<string, unknown>
export interface Hydrated {
  issues: Map<string, Row>
  series: Map<string, Row>
  books: Map<string, Row>
  editions: Map<string, Row>
}

export interface Group {
  key: string
  seriesId: string | null
  label: string
  cover: string | null
  slug: string | null
  entries: JourneyEntryRow[]
}

/**
 * Group CONSECUTIVE entries that share a series.
 *
 * Consecutive is the whole point. Grouping every Darth Vader issue together
 * regardless of position would collapse the Vader Down crossover back into
 * series order and destroy the sequence the journey exists to express. Keeping
 * runs consecutive means the alternation stays visible as a series of small
 * groups, and `seq` is never touched -- this is display only.
 */
export function groupEntries(entries: JourneyEntryRow[], h: Hydrated | null): Group[] {
  const out: Group[] = []
  for (const e of entries) {
    const issue = e.issue_id ? h?.issues.get(e.issue_id) : null
    const direct = e.series_id ? h?.series.get(e.series_id) : null
    const seriesId = (issue?.series_id as string | undefined) ?? e.series_id ?? null
    const parent = seriesId ? h?.series.get(seriesId) : null
    const base = direct ?? parent

    const label = base
      ? `${base.name as string}${base.volume_year ? ` (${base.volume_year as number})` : ''}`
      : ((issue?.series_name as string) ?? 'Unknown')

    const last = out[out.length - 1]
    if (last && seriesId && last.seriesId === seriesId) {
      last.entries.push(e)
      continue
    }
    out.push({
      key: `${seriesId ?? e.id}-${out.length}`,
      seriesId,
      label,
      cover: ((base?.cover_url ?? issue?.cover_url) as string | null) ?? null,
      slug: (base?.slug as string | undefined) ?? (issue?.series_slug as string | undefined) ?? null,
      entries: [e],
    })
  }
  return out
}

interface Props {
  entries: JourneyEntryRow[]
  hydrated: Hydrated | null
  isDone: (id: string) => boolean
  onToggle?: (entry: JourneyEntryRow) => void
  canReorder: boolean
  /** Editing exposes per-entry move and remove controls. */
  editing?: boolean
  onReorder?: (orderedEntryIds: string[]) => void | Promise<void>
  onRemove?: (entryIds: string[]) => void | Promise<void>
}

export function JourneyOrder({
  entries, hydrated, isDone, onToggle, canReorder, editing = false, onReorder, onRemove,
}: Props) {
  const [flat, setFlat] = useState(false)
  const [open, setOpen] = useState<Record<string, boolean>>({})

  // Local state is the flat ENTRY order, not the groups. Groups are derived, so
  // an entry moved out of its run re-forms the groups around it -- which is how
  // a crossover gets interleaved by hand.
  const [local, setLocal] = useState<JourneyEntryRow[] | null>(null)
  const effective = local ?? entries
  const groups = useMemo(() => groupEntries(effective, hydrated), [effective, hydrated])

  // Pointer-event drag rather than HTML5 drag-and-drop: the HTML5 API does not
  // fire on touch at all, so on iPad the handle was inert. Pointer events cover
  // mouse, trackpad, touch and stylus with one code path.
  const dragging = useRef<string | null>(null)
  const [dragKey, setDragKey] = useState<string | null>(null)
  const rows = useRef(new Map<string, HTMLLIElement>())

  // Grouping is frozen for the duration of a drag. Without this, moving a group
  // can merge the two runs it used to sit between, the dragged group's key stops
  // existing mid-gesture, and the drag dies in the user's hand.
  const [frozen, setFrozen] = useState<Group[] | null>(null)
  const view = frozen ?? groups

  // A saved reorder reloads the entries and they come back in the new order, so
  // the local order stays correct and is kept to avoid a flicker. But if the SET
  // of entries changes -- one added or removed, here or elsewhere -- the local
  // order is stale and would hide the change, so drop it.
  const idSet = useMemo(() => entries.map((e) => e.id).sort().join(','), [entries])
  useEffect(() => { setLocal(null) }, [idSet])

  // Button presses commit on a short trailing timer: each press is a whole
  // reorder RPC, and without this a run of taps fires racing writes that can
  // land out of order. The pending list is flushed on unmount so navigating
  // away does not silently drop the last move.
  const pending = useRef<string[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  function flush() {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    const ids = pending.current
    pending.current = null
    if (!ids || !onReorder) return
    Promise.resolve(onReorder(ids)).catch(() => setLocal(null))
  }

  // Unmount only. A cleanup without a dependency array runs before EVERY
  // re-render, which would flush on each keystroke of state and defeat the
  // debounce entirely; the ref keeps the latest flush without re-subscribing.
  const flushRef = useRef(flush)
  flushRef.current = flush
  useEffect(() => () => flushRef.current(), [])

  function save(list: JourneyEntryRow[], immediate = false) {
    setLocal(list)
    if (!onReorder) return
    pending.current = list.map((e) => e.id)
    if (immediate) { flush(); return }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(flush, 500)
  }

  // running position so numbers stay continuous across collapsed groups
  const startIndex = useMemo(() => {
    const m = new Map<string, number>()
    let n = 0
    for (const g of view) { m.set(g.key, n); n += g.entries.length }
    return m
  }, [view])

  /** Move a whole group (a consecutive run of one series) to another slot. */
  function moveGroupToIndex(key: string, to: number) {
    const blocks = (frozen ?? groups).map((g) => ({ key: g.key, entries: g.entries }))
    const from = blocks.findIndex((b) => b.key === key)
    if (from < 0 || to < 0 || to >= blocks.length || from === to) return
    const next = [...blocks]
    const [b] = next.splice(from, 1)
    next.splice(to, 0, b)
    setFrozen(next.map((b2) => (frozen ?? groups).find((g) => g.key === b2.key)!) )
    setLocal(next.flatMap((b2) => b2.entries))
  }

  /** Swap one entry with its neighbour in the flat reading order. */
  function moveEntry(id: string, dir: -1 | 1) {
    const list = [...effective]
    const i = list.findIndex((e) => e.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= list.length) return
    const tmp = list[i]; list[i] = list[j]; list[j] = tmp
    save(list)
  }

  function onHandleDown(ev: React.PointerEvent<HTMLElement>, key: string) {
    ev.preventDefault()
    dragging.current = key
    setDragKey(key)
    setFrozen(groups)
    // Capture is an optimisation, not a requirement: without it a fast drag
    // that outruns the handle stops early. Never let it abort the drag.
    try { ev.currentTarget.setPointerCapture(ev.pointerId) } catch { /* no capture */ }
  }

  function onHandleMove(ev: React.PointerEvent<HTMLElement>) {
    const key = dragging.current
    if (!key) return
    ev.preventDefault()

    const list = frozen ?? groups
    const at = list.findIndex((g) => g.key === key)
    if (at < 0) return

    // Compare against the NEIGHBOUR's midpoint, one step at a time, and never
    // against the dragged row itself. Testing every row's midpoint instead
    // makes the list oscillate: once two rows of different heights swap, the
    // pointer lands back inside the old row's half and the test flips again.
    const mid = (i: number) => {
      const el = rows.current.get(list[i].key)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return r.top + r.height / 2
    }

    const up = at > 0 ? mid(at - 1) : null
    if (up !== null && ev.clientY < up) { moveGroupToIndex(key, at - 1); return }
    const down = at < list.length - 1 ? mid(at + 1) : null
    if (down !== null && ev.clientY > down) moveGroupToIndex(key, at + 1)
  }

  function endDrag() {
    const wasDragging = dragging.current
    dragging.current = null
    setDragKey(null)
    setFrozen(null)
    if (wasDragging && local) save(local, true)
  }

  function onHandleKey(ev: React.KeyboardEvent<HTMLElement>, key: string) {
    // Keyboard reordering is not a nicety: it is the only way to do this
    // without a pointer, and it is exact where a drag is approximate.
    const dir = ev.key === 'ArrowUp' ? -1 : ev.key === 'ArrowDown' ? 1 : 0
    if (!dir) return
    ev.preventDefault()
    const at = groups.findIndex((g) => g.key === key)
    if (at < 0) return
    const to = at + dir
    if (to < 0 || to >= groups.length) return
    const blocks = groups.map((g) => g.entries)
    const next = [...blocks]
    const [b] = next.splice(at, 1)
    next.splice(to, 0, b)
    save(next.flat(), true)
  }

  async function remove(ids: string[]) {
    if (!onRemove || ids.length === 0) return
    // Any queued reorder refers to entries that are about to go; drop it rather
    // than send a list the server will reject for being the wrong length.
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    pending.current = null
    setLocal(effective.filter((e) => !ids.includes(e.id)))
    try { await onRemove(ids) } catch { setLocal(null) }
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[12px] text-ink-3">
          <span>{plural(entries.length, 'entry', 'entries')}</span>
          {!flat && <span>· {plural(view.length, 'group')}</span>}
        </div>
        <button
          type="button"
          onClick={() => setFlat((f) => !f)}
          className="focusable rounded-full border border-line px-3 py-1 text-[12px] text-ink-2 hover:text-ink"
        >
          {flat ? 'Group by series' : 'Flat reading order'}
        </button>
      </div>

      {flat ? (
        <ol className="flex flex-col">
          {effective.map((e, i) => (
            <EntryRow key={e.id} entry={e} n={i + 1} hydrated={hydrated}
                      isDone={isDone} onToggle={onToggle} editing={editing}
                      canMoveUp={i > 0} canMoveDown={i < effective.length - 1}
                      onMove={(dir) => moveEntry(e.id, dir)}
                      onRemove={onRemove ? () => remove([e.id]) : undefined} />
          ))}
        </ol>
      ) : (
        <ul className={`flex flex-col gap-1 ${dragKey ? 'select-none' : ''}`}>
          {view.map((g) => {
            const single = g.entries.length === 1
            const isOpen = open[g.key] ?? single
            const doneCount = g.entries.filter((e) => {
              const id = e.issue_id ?? e.book_id
              return id ? isDone(id) : false
            }).length
            const base = startIndex.get(g.key) ?? 0

            return (
              <li
                key={g.key}
                ref={(el) => { if (el) rows.current.set(g.key, el); else rows.current.delete(g.key) }}
                className={`rounded-xl border transition-colors ${
                  dragKey === g.key
                    ? 'border-accent/70 bg-accent/10 shadow-lg'
                    : 'border-transparent'
                }`}
              >
                <div className="flex min-h-16 items-center gap-2 px-3 py-2 hover:bg-white/[0.04] sm:gap-3">
                  {canReorder && (
                    <span
                      role="button"
                      tabIndex={0}
                      onPointerDown={(ev) => onHandleDown(ev, g.key)}
                      onPointerMove={onHandleMove}
                      onPointerUp={endDrag}
                      onPointerCancel={endDrag}
                      onKeyDown={(ev) => onHandleKey(ev, g.key)}
                      title="Drag, or use the arrow keys, to reorder"
                      className="focusable -ml-1 cursor-grab touch-none select-none px-1 text-ink-3 active:cursor-grabbing"
                      aria-label={`Reorder ${g.label}. Use arrow up and arrow down to move it.`}
                    >
                      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden>
                        <circle cx="7" cy="5" r="1.4" /><circle cx="13" cy="5" r="1.4" />
                        <circle cx="7" cy="10" r="1.4" /><circle cx="13" cy="10" r="1.4" />
                        <circle cx="7" cy="15" r="1.4" /><circle cx="13" cy="15" r="1.4" />
                      </svg>
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => setOpen((o) => ({ ...o, [g.key]: !isOpen }))}
                    className="focusable flex shrink-0 items-center justify-center rounded-md p-1 text-ink-3 hover:text-ink"
                    aria-expanded={isOpen}
                    aria-label={isOpen ? `Collapse ${g.label}` : `Expand ${g.label}`}
                  >
                    <ChevronIcon className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                  </button>

                  <div className="w-10 shrink-0 sm:w-11">
                    {g.slug
                      ? <Link to={`/series/${g.slug}`} className="focusable block">
                          <Cover src={g.cover} title={g.label} slug={g.key} />
                        </Link>
                      : <Cover src={g.cover} title={g.label} slug={g.key} />}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-semibold text-ink">{g.label}</p>
                    <div className="mt-1 flex items-center gap-2">
                      <span className="shrink-0 text-[12px] text-ink-3">
                        {plural(g.entries.length, 'issue')}
                      </span>
                      <ProgressBar value={g.entries.length ? (doneCount / g.entries.length) * 100 : 0}
                                   className="max-w-[120px] flex-1" />
                      <span className="shrink-0 text-[11px] tabular-nums text-ink-3">
                        {doneCount}/{g.entries.length}
                      </span>
                    </div>
                  </div>

                  {editing && onRemove ? (
                    <button
                      type="button"
                      onClick={() => remove(g.entries.map((e) => e.id))}
                      className="focusable flex shrink-0 items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11.5px] text-ink-3 hover:border-red-500/50 hover:text-red-200"
                      aria-label={`Remove ${g.label} from this journey`}
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                      {g.entries.length > 1 ? g.entries.length : null}
                    </button>
                  ) : doneCount === g.entries.length && g.entries.length > 0 ? (
                    <Tag className="!text-progress">Read</Tag>
                  ) : null}
                </div>

                {isOpen && (
                  <ol className="ml-8 border-l border-line pl-2">
                    {g.entries.map((e, i) => {
                      const flatIndex = effective.findIndex((x) => x.id === e.id)
                      return (
                        <EntryRow key={e.id} entry={e} n={base + i + 1} hydrated={hydrated}
                                  isDone={isDone} onToggle={onToggle} editing={editing}
                                  canMoveUp={flatIndex > 0}
                                  canMoveDown={flatIndex < effective.length - 1}
                                  onMove={(dir) => moveEntry(e.id, dir)}
                                  onRemove={onRemove ? () => remove([e.id]) : undefined} />
                      )
                    })}
                  </ol>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function EntryRow({
  entry, n, hydrated, isDone, onToggle, editing = false,
  canMoveUp = false, canMoveDown = false, onMove, onRemove,
}: {
  entry: JourneyEntryRow; n: number; hydrated: Hydrated | null
  isDone: (id: string) => boolean; onToggle?: (e: JourneyEntryRow) => void
  editing?: boolean; canMoveUp?: boolean; canMoveDown?: boolean
  onMove?: (dir: -1 | 1) => void; onRemove?: () => void
}) {
  const issue = entry.issue_id ? hydrated?.issues.get(entry.issue_id) : null
  const series = entry.series_id ? hydrated?.series.get(entry.series_id) : null
  const parent = issue?.series_id ? hydrated?.series.get(issue.series_id as string) : null
  const unit = issue ?? series
  const label = issue
    ? `${issue.series_name as string}${parent?.volume_year ? ` (${parent.volume_year as number})` : ''}`
    : ((series?.name as string) ?? 'Unknown entry')
  const trackId = entry.issue_id ?? entry.book_id
  const done = trackId ? isDone(trackId) : false
  const to = entry.issue_id ? `/issue/${entry.issue_id}`
    : series ? `/series/${series.slug as string}` : '#'

  return (
    <li className="group flex min-h-12 items-center gap-2 rounded-lg px-2 py-1.5 sm:gap-3 hover:bg-white/[0.04]">
      <span className="w-6 shrink-0 text-right text-[12px] font-bold tabular-nums text-ink-3">{n}</span>
      <Link to={to} className="focusable min-w-0 flex-1">
        <p className={`truncate text-[13px] ${done ? 'text-ink-3 line-through' : 'text-ink'}`}>
          {label}
          {issue?.number ? <span className="text-ink-3"> #{issue.number as string}</span> : null}
        </p>
        {entry.note ? <p className="truncate text-[11px] text-ink-3">{entry.note}</p> : null}
      </Link>
      {entry.optional ? <Tag>Optional</Tag> : null}

      {editing ? (
        <div className="flex shrink-0 items-center gap-0.5">
          {/* One step at a time, by button: this is how an issue is pulled out
              of its run to interleave a crossover, and it works on touch. */}
          <button
            type="button" disabled={!canMoveUp} onClick={() => onMove?.(-1)}
            aria-label="Move earlier"
            className="focusable rounded-md p-1 text-ink-3 enabled:hover:text-ink disabled:opacity-25"
          >
            <ChevronDown className="h-3.5 w-3.5 rotate-180" />
          </button>
          <button
            type="button" disabled={!canMoveDown} onClick={() => onMove?.(1)}
            aria-label="Move later"
            className="focusable rounded-md p-1 text-ink-3 enabled:hover:text-ink disabled:opacity-25"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          {onRemove ? (
            <button
              type="button" onClick={onRemove} aria-label="Remove from this journey"
              className="focusable rounded-md p-1 text-ink-3 hover:text-red-200"
            >
              <TrashIcon className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      ) : trackId && onToggle ? (
        <button
          type="button"
          onClick={() => onToggle(entry)}
          aria-label={done ? 'Mark unread' : 'Mark read'}
          className={`focusable flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
            done ? 'border-progress bg-progress/15 text-progress' : 'border-line text-ink-3 hover:border-line-hi'
          }`}
        >
          {done ? <CheckIcon className="h-3.5 w-3.5" /> : null}
        </button>
      ) : null}
      {!unit && <span className="text-[11px] text-ink-3">not in catalog</span>}
    </li>
  )
}
