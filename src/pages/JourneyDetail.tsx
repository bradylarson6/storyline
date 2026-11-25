import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAsync, useLocal } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import { useProgress } from '@/hooks/useProgress'
import * as db from '@/lib/db'
import {
  Cover, Button, Tag, Empty, ErrorBox, ProgressBar, useToast, Unknown, IconButton,
} from '@/components/ui'
import { ChevronLeft, CheckIcon, PlayIcon, InfoIcon } from '@/components/Icons'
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
  const [level, setLevel] = useState<JourneyLevel>('essential')
  const [saving, setSaving] = useState(false)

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

  const updateAvailable =
    saved.data && version.data && saved.data.version_id !== version.data.id

  if (journey.loading) {
    return <div className="px-4 py-6 lg:px-8"><div className="skeleton h-56 w-full rounded-2xl" /></div>
  }
  if (journey.error) return <ErrorBox error={journey.error} retry={journey.reload} />
  if (!journey.data) return <Empty title="Journey not found" body={`No journey with the slug “${slug}”.`} />

  const j = journey.data

  async function start() {
    if (!user) { nav('/signin'); return }
    if (!jid || !activeVersionId) return
    setSaving(true)
    try {
      await db.saveUserJourney(user.id, jid, activeVersionId, level)
      saved.reload()
      toast.push(`Started “${j.title}” at ${level} level`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not save', 'err')
    } finally { setSaving(false) }
  }

  return (
    <div className="animate-rise">
      <div className="relative">
        <div className="relative h-[210px] w-full overflow-hidden sm:h-[280px] lg:h-[330px]">
          <Cover
            src={j.cover_url} title={j.title} slug={j.slug} shape="wide" eager
            className="!absolute !inset-0 !h-full !w-full !rounded-none"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-bg via-bg/65 to-bg/15" />
        </div>
        <button
          type="button" onClick={() => nav(-1)} aria-label="Back"
          className="focusable absolute left-3 top-3 grid h-10 w-10 place-items-center rounded-full bg-black/45 text-white backdrop-blur hover:bg-black/65 md:hidden"
        >
          <ChevronLeft />
        </button>

        <div className="relative -mt-20 px-4 md:px-6 lg:-mt-24 lg:px-8">
          <h1 className="max-w-3xl text-[24px] font-extrabold leading-tight tracking-tight sm:text-[30px] lg:text-[38px]">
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

          <div className="mt-4 flex gap-2">
            <Button
              variant="primary" size="lg" busy={saving} onClick={start}
              className="flex-1 sm:flex-none sm:px-10"
            >
              <PlayIcon className="h-4 w-4" />
              {saved.data ? 'Update level' : 'Start journey'}
            </Button>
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
      </div>

      {/* levels */}
      <div className="mt-6 px-4 md:px-6 lg:px-8">
        <div className="flex gap-2">
          {LEVELS.map((l) => (
            <button
              key={l.id} type="button" onClick={() => setLevel(l.id)}
              className={`focusable min-h-[44px] flex-1 rounded-xl border px-3 py-2 text-left transition-colors ${
                level === l.id
                  ? 'border-accent/60 bg-accent/12'
                  : 'border-line-hi bg-surface hover:bg-surface-hi'
              }`}
            >
              <span className={`block text-[13px] font-bold ${level === l.id ? 'text-accent' : 'text-ink'}`}>
                {l.label}
              </span>
              <span className="mt-0.5 block text-[11px] leading-tight text-ink-3">
                {(entries.data ?? []).filter((e) => RANK[e.level] <= RANK[l.id]).length} entries
              </span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-[12px] text-ink-3">{LEVELS.find((l) => l.id === level)!.hint}</p>
      </div>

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
          ) : visible.length === 0 ? (
            <Empty title="No entries at this level" body="Try Recommended or Complete." />
          ) : (
            <ol className="flex flex-col">
              {visible.map((e, i) => {
                const issue = e.issue_id ? hydrated.data?.issues.get(e.issue_id) : null
                const series = e.series_id ? hydrated.data?.series.get(e.series_id) : null
                const book = e.book_id ? hydrated.data?.books.get(e.book_id) : null
                const ed = e.edition_id ? hydrated.data?.editions.get(e.edition_id) : null
                const unit = issue ?? series ?? book ?? ed
                // For an issue, name the run and its volume year rather than the
                // provider's display string, which already embeds the number and
                // omits the volume -- two Darth Vader #1s are not the same comic.
                const issueSeries = issue?.series_id
                  ? hydrated.data?.series.get(issue.series_id as string)
                  : null
                const title = issue
                  ? `${issue.series_name as string}${issueSeries?.volume_year ? ` (${issueSeries.volume_year as number})` : ''}`
                  : ((unit?.title ?? unit?.name ?? 'Unknown entry') as string)
                const cover = (unit?.cover_url ?? null) as string | null
                const trackId = e.issue_id ?? e.book_id
                const isDone = trackId ? prog.isDone(trackId) : false
                const to = e.series_id && series
                  ? `/series/${series.slug as string}`
                  : e.issue_id ? `/issue/${e.issue_id}` : '#'

                return (
                  <li key={e.id} className="group flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/[0.04]">
                    <span className="w-6 shrink-0 text-right text-[13px] tnum font-bold text-ink-3">{i + 1}</span>
                    <Link to={to} className="focusable w-[42px] shrink-0">
                      <Cover src={cover} title={title} slug={e.id} />
                    </Link>
                    <Link to={to} className="focusable min-w-0 flex-1">
                      <p className={`truncate text-[14px] font-semibold ${isDone ? 'text-ink-3' : 'text-ink'}`}>
                        {title}
                        {issue?.number ? <span className="text-ink-3"> #{issue.number as string}</span> : null}
                      </p>
                      <p className="truncate text-[12px] text-ink-3">
                        {e.note
                          ?? (issue?.the_date
                                ? new Date(issue.the_date as string).toLocaleDateString(undefined, { year: 'numeric', month: 'short' })
                                : series?.issue_count
                                  ? `${series.issue_count} issues`
                                  : null)}
                      </p>
                    </Link>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {e.optional ? <Tag>Optional</Tag> : null}
                      {e.level !== 'essential' ? <Tag>{e.level}</Tag> : null}
                      {trackId ? (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!user) { nav('/signin'); return }
                            try { await prog.toggle(trackId, e.issue_id ? 'issue' : 'book') }
                            catch { toast.push('Could not save', 'err') }
                          }}
                          aria-pressed={isDone}
                          aria-label={isDone ? 'Mark unread' : 'Mark read'}
                          className={`focusable grid h-7 w-7 place-items-center rounded-full border transition-colors ${
                            isDone ? 'border-done bg-done text-black' : 'border-line-hi text-transparent hover:border-ink-3'
                          }`}
                        >
                          <CheckIcon className="h-3.5 w-3.5" strokeWidth={3} />
                        </button>
                      ) : null}
                    </div>
                  </li>
                )
              })}
            </ol>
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
