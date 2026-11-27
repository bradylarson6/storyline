import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAsync, useLocal } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import { useProgress } from '@/hooks/useProgress'
import { JourneyOrder } from '@/components/JourneyOrder'
import * as db from '@/lib/db'
import { addSeriesToJourney } from '@/lib/importOrder'
import {
  Cover, Button, Tag, Empty, ErrorBox, ProgressBar, useToast, Unknown, IconButton, Sheet,
} from '@/components/ui'
import { ChevronLeft, CheckIcon, PlayIcon, InfoIcon, PlusIcon, SearchIcon, LibraryIcon } from '@/components/Icons'
import { pct } from '@/lib/format'
import type { JourneyLevel } from '@/types/db'

type Tab = 'overview' | 'order' | 'details'

const LEVELS: { id: JourneyLevel; label: string; hint: string }[] = [
  { id: 'essential',   label: 'Essential',   hint: 'The shortest path that still makes sense.' },
  { id: 'recommended', label: 'Recommended', hint: 'Essential plus the strongest supporting material.' },
  { id: 'complete',    label: 'Complete',    hint: 'Everything, including tie-ins and optional reading.' },
]

const RANK: Record<JourneyLevel, number> = { essential: 0, recommended: 1, complete: 2 }

export default function JourneyDetail() {
  const { slug = '' } = useParams()
  const { user } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [tab, setTab] = useLocal<Tab>('sl.journeyTab', 'order')
  const [selectedLevel, setLevel] = useState<JourneyLevel | null>(null)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)

  const journey = useAsync(() => db.getJourney(slug), [slug])
  const jid = journey.data?.id as string | undefined

  const version = useAsync(async () => (jid ? db.getCurrentVersion(jid) : null), [jid])
  const versions = useAsync(async () => (jid ? db.getJourneyVersions(jid) : []), [jid])
  const prereqs = useAsync(async () => (jid ? db.getJourneyPrereqs(jid) : []), [jid])
  const saved = useAsync(async () => {
    if (!user || !jid) return null
    const rows = await db.listUserJourneys()
    return rows.find((r) => r.journey_id === jid) ?? null
  }, [user?.id, jid])

  // A saved reader stays pinned to their version; everyone else sees current.
  const activeVersionId = saved.data?.version_id ?? version.data?.id ?? null

  const entries = useAsync(
    async () => (activeVersionId ? db.getJourneyEntries(activeVersionId) : []),
    [activeVersionId],
  )
  const hydrated = useAsync(
    async () => (entries.data?.length ? db.hydrateEntries(entries.data) : null),
    [entries.data],
  )

  const levelCounts = LEVELS.map((option) => ({
    ...option,
    count: (entries.data ?? []).filter((entry) => RANK[entry.level] <= RANK[option.id]).length,
  }))
  const levelOptions = levelCounts.filter((option, index) => option.count > 0
    && levelCounts.findIndex((other) => other.count === option.count) === index)
  const requestedLevel = selectedLevel ?? (saved.data?.level as JourneyLevel | undefined) ?? 'essential'
  const requestedCount = levelCounts.find((option) => option.id === requestedLevel)?.count
  const level = requestedCount ? requestedLevel : levelOptions[0]?.id ?? requestedLevel
  const selectedOption = levelOptions.find((option) => option.count === requestedCount) ?? levelOptions[0]

  const visible = useMemo(
    () => (entries.data ?? []).filter((e) => RANK[e.level] <= RANK[level]),
    [entries.data, level],
  )

  const issueIds = useMemo(
    () => visible.map((e) => e.issue_id).filter(Boolean) as string[],
    [visible],
  )
  const bookIds = useMemo(
    () => visible.map((e) => e.book_id).filter(Boolean) as string[],
    [visible],
  )
  const prog = useProgress(user?.id ?? null, issueIds, bookIds)

  const trackable = issueIds.length + bookIds.length
  const done = useMemo(
    () => [...issueIds, ...bookIds].filter((id) => prog.isDone(id)).length,
    [issueIds, bookIds, prog],
  )

  const mine = Boolean(user && journey.data?.user_id && journey.data.user_id === user.id)

  // Searching the catalog server-side: 18,149 series never come to the browser.
  const found = useAsync(
    async () => (addOpen && q.trim().length >= 2 ? db.findSeries(q.trim(), 8) : []),
    [addOpen, q],
  )

  const updateAvailable =
    saved.data && version.data && saved.data.version_id !== version.data.id

  if (journey.loading) {
    return <div className="px-4 py-6 lg:px-8"><div className="skeleton h-56 w-full rounded-2xl" /></div>
  }
  if (journey.error) return <ErrorBox error={journey.error} retry={journey.reload} />
  if (!journey.data) return <Empty title="Journey not found" body={`No journey with the slug “${slug}”.`} />

  const j = journey.data

  async function makeCopy() {
    if (!user) { nav('/signin'); return }
    if (!jid) return
    setBusy(true)
    try {
      const copy = await db.duplicateJourney(jid, `${j.title} (my version)`)
      toast.push('Copied — this one is yours to edit')
      nav(`/journeys/${copy.journey_slug}`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not copy', 'err')
    } finally { setBusy(false) }
  }

  async function addSeries(seriesId: string, name: string) {
    if (!activeVersionId) return
    setBusy(true)
    try {
      const res = await addSeriesToJourney(activeVersionId, seriesId, null)
      entries.reload()
      setAddOpen(false)
      setQ('')
      toast.push(res.asSeries
        ? `Added ${name} — no issues in the catalog yet, so the series is recorded`
        : `Added ${res.added} issue${res.added === 1 ? '' : 's'} from ${name}`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not add', 'err')
    } finally { setBusy(false) }
  }

  async function start(addToLibrary = false) {
    if (!user) { nav('/signin'); return }
    if (!jid || !activeVersionId) return
    setSaving(true)
    try {
      await db.saveUserJourney(user.id, jid, activeVersionId, level)
      saved.reload()
      toast.push(addToLibrary ? 'Journey added to Library' : saved.data ? 'Reading level updated' : `Started “${j.title}”`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not save', 'err')
    } finally { setSaving(false) }
  }

  return (
    <div className="animate-rise">
      <header className={`journey-header relative px-4 pb-5 md:px-6 lg:px-8 ${j.cover_url ? 'journey-header-with-art' : 'pt-16 md:pt-8'}`}>
        {j.cover_url ? (
          <Cover
            src={j.cover_url} title={j.title} slug={j.slug} shape="wide" eager
            className="journey-artwork journey-header-cover !rounded-lg"
          />
        ) : null}
        <button
          type="button" onClick={() => nav(-1)} aria-label="Back"
          className="focusable absolute left-4 top-3 z-10 grid h-11 w-11 place-items-center rounded-full bg-black/45 text-white backdrop-blur hover:bg-black/65 md:hidden"
        >
          <ChevronLeft />
        </button>

        <div className="min-w-0">
          <p className="mb-2 text-xs font-semibold text-ink-2">Journey</p>
          <h1 className="max-w-3xl story-detail-title font-extrabold">
            {j.title}
          </h1>
          {j.description ? (
            <p className="mt-2.5 max-w-2xl text-[14px] leading-relaxed text-ink-2">{j.description}</p>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-1.5">
            {(j.universes as unknown as { name: string } | null)?.name
              ? <Tag>{(j.universes as unknown as { name: string }).name}</Tag> : null}
            {(j.continuities as unknown as { name: string } | null)?.name
              ? <Tag>{(j.continuities as unknown as { name: string }).name}</Tag> : null}
            <Tag>{visible.length} entries</Tag>
            {version.data ? <Tag>Version {version.data.version}</Tag> : null}
          </div>

          {j.speculative_note ? (
            <p className="mt-4 flex max-w-2xl items-start gap-2 rounded-xl border border-line-hi bg-elev px-3.5 py-3 text-[12.5px] leading-relaxed text-ink-2">
              <InfoIcon className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
              {j.speculative_note}
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="primary" size="lg" busy={saving} onClick={() => saved.data && levelOptions.length <= 1 ? nav('/library?view=journeys') : void start()}
              className="flex-1 sm:flex-none sm:px-10"
            >
              <PlayIcon className="h-4 w-4" />
              {saved.data && levelOptions.length > 1 ? 'Update level' : saved.data ? 'View Library' : 'Start journey'}
            </Button>
            {!saved.data ? (
              <Button size="lg" busy={saving} onClick={() => start(true)}>
                <LibraryIcon className="h-4 w-4" /> Add to Library
              </Button>
            ) : levelOptions.length > 1 ? (
              <Link to="/library?view=journeys" className="focusable inline-flex min-h-12 items-center gap-2 rounded-lg border border-line-hi px-3 text-sm font-semibold hover:bg-surface">
                <LibraryIcon className="h-4 w-4" /> In your Library
              </Link>
            ) : null}
            {saved.data ? (
              <IconButton
                label="Remove from your journeys"
                className="h-12 w-12 border border-line-hi bg-surface"
                onClick={async () => {
                  if (!jid) return
                  await db.removeUserJourney(jid); saved.reload(); toast.push('Removed')
                }}
              >
                <CheckIcon className="h-[18px] w-[18px] text-accent" />
              </IconButton>
            ) : null}
          </div>

          {updateAvailable ? (
            <div className="mt-3 flex max-w-2xl flex-wrap items-center gap-3 rounded-xl border border-accent/30 bg-accent/[0.07] px-3.5 py-3">
              <p className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-ink-2">
                A newer version of this journey is available. Your sequence has not been
                changed — take the update only when you want to.
              </p>
              <Button
                size="sm"
                onClick={async () => {
                  if (!jid || !version.data) return
                  await db.adoptJourneyVersion(jid, version.data.id)
                  saved.reload(); entries.reload()
                  toast.push('Updated to the latest version')
                }}
              >
                Take update
              </Button>
            </div>
          ) : null}
        </div>
      </header>

      {/* levels */}
      {levelOptions.length > 1 ? <div className="mt-6 px-4 md:px-6 lg:px-8">
        <div role="group" aria-label="Reading level" className="flex flex-wrap gap-2">
          {levelOptions.map((l) => (
            <button
              key={l.id} type="button" aria-pressed={selectedOption?.id === l.id} onClick={() => setLevel(l.id)}
              className={`focusable min-h-[44px] flex-1 rounded-xl border px-3 py-2 text-left transition-colors ${
                selectedOption?.id === l.id
                  ? 'border-accent/60 bg-accent/12'
                  : 'border-line-hi bg-surface hover:bg-surface-hi'
              }`}
            >
              <span className={`block text-[13px] font-bold ${selectedOption?.id === l.id ? 'text-accent' : 'text-ink'}`}>
                {l.label}
              </span>
              <span className="mt-0.5 block text-[11px] leading-tight text-ink-3">
                {l.count} {l.count === 1 ? 'entry' : 'entries'}
              </span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-[12px] text-ink-3">{selectedOption?.hint}</p>
      </div> : null}

      {user && trackable > 0 ? (
        <div className="mt-5 px-4 md:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] font-semibold tnum text-ink-2">
              {done} of {trackable} read
            </span>
            <span className="text-[13px] tnum text-ink-3">{pct(done, trackable)}%</span>
          </div>
          <div className="mt-2"><ProgressBar value={pct(done, trackable)} /></div>
        </div>
      ) : null}

      {/* tabs */}
      <div className="mt-6 border-b border-line px-4 md:px-6 lg:px-8">
        <div className="flex gap-6">
          {([['overview', 'Overview'], ['order', 'Reading Order'], ['details', 'Details']] as const)
            .map(([id, label]) => (
              <button
                key={id} type="button" onClick={() => setTab(id)}
                className={`focusable relative min-h-[44px] text-[14px] font-semibold transition-colors ${
                  tab === id ? 'text-ink' : 'text-ink-3 hover:text-ink-2'
                }`}
              >
                {label}
                {tab === id ? <span className="absolute inset-x-0 -bottom-px h-[2.5px] rounded-full bg-accent" /> : null}
              </button>
            ))}
        </div>
      </div>

      <div className="px-4 py-5 pb-12 md:px-6 lg:px-8">
        {tab === 'overview' ? (
          <div className="max-w-2xl space-y-5">
            {j.audience ? <Block label="Who this is for">{j.audience}</Block> : null}
            {j.objective ? <Block label="What you will have read">{j.objective}</Block> : null}
            {prereqs.data?.length ? (
              <Block label="Before you start">
                <ul className="list-inside list-disc space-y-1">
                  {prereqs.data.map((p) => <li key={p.id}>{p.label}</li>)}
                </ul>
              </Block>
            ) : null}
            {!j.audience && !j.objective && !prereqs.data?.length ? (
              <Unknown>No overview has been recorded for this journey.</Unknown>
            ) : null}
          </div>
        ) : tab === 'order' ? (
          entries.loading || hydrated.loading ? (
            <div className="flex flex-col gap-2">
              {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-16 rounded-xl" />)}
            </div>
          ) : visible.length === 0 && !mine ? (
            <Empty title="No entries at this level" body="Try Recommended or Complete." />
          ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {mine ? (
                <>
                  <Button
                    size="sm"
                    variant={editing ? 'primary' : undefined}
                    onClick={() => {
                      const next = !editing
                      setEditing(next)
                      // Reordering rewrites the whole version, so editing a
                      // filtered level would submit a partial sequence. Show
                      // everything while editing.
                      if (next) setLevel('complete')
                    }}
                  >
                    {editing ? 'Done editing' : 'Edit order'}
                  </Button>
                  <Button size="sm" onClick={() => setAddOpen(true)}>
                    <PlusIcon className="h-3.5 w-3.5" /> Add a series
                  </Button>
                </>
              ) : (
                <Button size="sm" busy={busy} onClick={makeCopy}>
                  Make a copy I can edit
                </Button>
              )}
              {editing ? (
                <span className="text-[12px] text-ink-3">
                  Showing every entry. Drag a series to move the whole run; the arrows
                  move one issue at a time.
                </span>
              ) : null}
            </div>

            {visible.length === 0 ? (
              <Empty
                title="Nothing in this journey yet"
                body="Add a series to start building the reading order."
              />
            ) : (
            <JourneyOrder
              entries={visible}
              hydrated={hydrated.data ?? null}
              isDone={(id) => prog.isDone(id)}
              onToggle={async (e) => {
                const id = e.issue_id ?? e.book_id
                if (!id) return
                try { await prog.toggle(id, e.issue_id ? 'issue' : 'book') } catch { /* surfaced by the hook */ }
              }}
              canReorder={mine}
              editing={editing}
              onReorder={async (ids) => {
                const vid = activeVersionId
                if (!vid) return
                if (ids.length !== (entries.data?.length ?? 0)) {
                  toast.push('Switch to Complete to reorder — some entries are hidden at this level', 'err')
                  throw new Error('partial order')
                }
                try {
                  await db.reorderJourneyEntries(vid, ids)
                  entries.reload()
                } catch (err) {
                  toast.push(err instanceof Error ? err.message : 'Could not save the new order', 'err')
                  throw err // lets JourneyOrder snap back to the saved order
                }
              }}
              onRemove={mine ? async (ids) => {
                const vid = activeVersionId
                if (!vid) return
                try {
                  const n = await db.removeJourneyEntries(vid, ids)
                  entries.reload()
                  toast.push(`Removed ${n} entr${n === 1 ? 'y' : 'ies'}`)
                } catch (err) {
                  toast.push(err instanceof Error ? err.message : 'Could not remove', 'err')
                  throw err
                }
              } : undefined}
            />
            )}
          </>
          )
        ) : (
          <div className="max-w-2xl space-y-5">
            <Block label="Versions">
              {versions.data?.length ? (
                <ul className="space-y-1.5">
                  {versions.data.map((v) => (
                    <li key={v.id} className="text-[13px]">
                      <span className="font-semibold text-ink-2">Version {v.version}</span>
                      {v.is_current ? <span className="ml-2 text-accent">current</span> : null}
                      {saved.data?.version_id === v.id ? <span className="ml-2 text-ink-3">· yours</span> : null}
                      {v.changelog ? <span className="block text-ink-3">{v.changelog}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : <Unknown>No version history.</Unknown>}
            </Block>
            <p className="text-[12px] leading-relaxed text-ink-3">
              Journeys are versioned deliberately. If the curation changes while you are
              part-way through, your sequence stays put and you are offered the update.
            </p>
          </div>
        )}
      </div>

      {/* ------------------------- add a series --------------------------- */}
      <Sheet open={addOpen} onClose={() => { setAddOpen(false); setQ('') }} title="Add a series">
        <label className="flex items-center gap-2 rounded-xl border border-line-hi bg-surface px-3">
          <SearchIcon className="h-4 w-4 shrink-0 text-ink-3" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Series name, e.g. Darth Vader"
            className="min-h-[46px] w-full bg-transparent text-[14px] outline-none placeholder:text-ink-3"
          />
        </label>

        <div className="mt-3 flex flex-col gap-1">
          {q.trim().length < 2 ? (
            <p className="px-1 text-[12.5px] text-ink-3">
              Type at least two characters. Every series in the catalog is searchable,
              not just the ones already loaded.
            </p>
          ) : found.loading ? (
            <div className="flex flex-col gap-1.5">
              {Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-12 rounded-xl" />)}
            </div>
          ) : found.data?.length ? (
            found.data.map((c) => (
              <button
                key={c.id} type="button" disabled={busy}
                onClick={() => addSeries(c.id, `${c.name}${c.volume_year ? ` (${c.volume_year})` : ''}`)}
                className="focusable flex min-h-[48px] items-center gap-3 rounded-xl px-3 text-left hover:bg-white/[0.05] disabled:opacity-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">
                    {c.name}{c.volume_year ? <span className="text-ink-3"> ({c.volume_year})</span> : null}
                  </span>
                  <span className="block truncate text-[11.5px] text-ink-3">
                    {[c.publisher_name, c.issue_count ? `${c.issue_count} issues` : null]
                      .filter(Boolean).join(' · ') || 'Unknown publisher'}
                  </span>
                </span>
                <PlusIcon className="h-4 w-4 shrink-0 text-ink-3" />
              </button>
            ))
          ) : (
            <p className="px-1 text-[12.5px] text-ink-3">No series matched that.</p>
          )}
        </div>

        <p className="mt-4 border-t border-line pt-3 text-[12px] leading-relaxed text-ink-3">
          Issues are added in number order at the end of the journey; move them where
          you want them afterwards. A series whose issues are not cached yet is fetched
          on demand, which takes a few seconds.
        </p>
      </Sheet>
    </div>
  )
}

function Block({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-3">{label}</h2>
      <div className="text-[14px] leading-relaxed text-ink-2">{children}</div>
    </div>
  )
}
