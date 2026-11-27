import { PageBack } from '@/components/PageBack'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAsync, useLocal } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import { useProgress } from '@/hooks/useProgress'
import * as db from '@/lib/db'
import * as booksApi from '@/lib/books'
import { ensureIssues, addSeriesToJourney, createJourneyFromSeries } from '@/lib/importOrder'
import { Cover, Button, Tag, Empty, ErrorBox, Sheet, useToast, Unknown, IconButton } from '@/components/ui'
import { IssueList } from '@/components/IssueList'
import { PlusIcon, HeartIcon, InfoIcon } from '@/components/Icons'
import { fmtRun, statusLabel, confidenceLabel, completionLabel } from '@/lib/format'
import type { SeriesStatus, Confidence } from '@/types/db'

import { seriesEditorialNotes } from '@/lib/seriesEditorialNotes'

type Tab = 'overview' | 'issues' | 'related'

export default function SeriesDetail() {
  const { slug = '' } = useParams()
  const { user } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [tab, setTab] = useLocal<Tab>('sl.seriesTab', 'issues')
  const [addOpen, setAddOpen] = useState(false)
  const [adding, setAdding] = useState(false)

  const series = useAsync(() => db.getSeriesBySlug(slug), [slug])
  const sid = series.data?.id as string | undefined

  // A book series holds volumes, not issues. Metron is a comics provider and
  // has nothing for "The Thrawn Trilogy", so asking it would spend a request
  // from a 20/minute quota to be told no.
  const isBookSeries = series.data?.media === 'book' || series.data?.media === 'audiobook'

  const issues = useAsync(async () => {
    if (!sid || isBookSeries) return []
    const first = await db.getSeriesIssues(sid)
    if (first.length > 0) return first
    // Nothing cached: pull this series from Metron on demand rather than
    // pre-harvesting a catalog of 18,149 series most people never open.
    const ok = await ensureIssues(sid)
    return ok ? await db.getSeriesIssues(sid) : []
  }, [sid, isBookSeries])

  const volumes = useAsync(
    async () => (sid && isBookSeries ? booksApi.getSeriesVolumes(sid) : []),
    [sid, isBookSeries],
  )
  const credits = useAsync(async () => (sid ? db.getSeriesCredits(sid) : []), [sid])
  const chars = useAsync(async () => (sid ? db.getSeriesCharacters(sid) : []), [sid])
  const editions = useAsync(async () => (sid ? db.getSeriesEditions(sid) : []), [sid])
  const cites = useAsync(async () => (sid ? db.getCitations('series', sid) : []), [sid])
  const playlists = useAsync(async () => (user ? db.listPlaylists() : []), [user?.id])
  const journeys = useAsync(async () => (user ? db.listEditableJourneys() : []), [user?.id])

  const issueIds = useMemo(
    () => (issues.data ?? []).map((i) => i.issue_id as string),
    [issues.data],
  )
  const prog = useProgress(user?.id ?? null, issueIds)

  const writers = useMemo(
    () => (credits.data ?? []).filter((c) => c.role === 'writer').map((c) => c.creators?.name).filter(Boolean),
    [credits.data],
  )

  if (series.loading) {
    return (
      <div className="px-4 py-6 lg:px-8">
        <div className="skeleton h-48 w-full rounded-2xl" />
        <div className="skeleton mt-4 h-7 w-2/3 rounded" />
        <div className="skeleton mt-2 h-4 w-1/3 rounded" />
      </div>
    )
  }
  if (series.error) return <ErrorBox error={series.error} retry={series.reload} />
  if (!series.data) {
    return <Empty title="Series not found" body={`No series with the slug “${slug}”.`} />
  }

  const s = series.data
  const editorial = seriesEditorialNotes[s.slug]
  const description = s.description ?? editorial?.description
  const writerNames = writers.length ? writers.slice(0, 2).join(', ') : editorial?.writer
  const databaseSources = cites.data ?? []
  const sources = [
    ...databaseSources,
    ...(editorial?.sources ?? []).filter((source) => !databaseSources.some((entry) => entry.url === source.url)),
  ]
  const totalIssues = (issues.data?.length ?? 0) || s.issue_count || 0

  async function addToPlaylist(playlistId: string) {
    if (!sid || adding) return
    setAdding(true)
    try {
      if (isBookSeries) {
        const vols = volumes.data ?? await booksApi.getSeriesVolumes(sid)
        for (const v of vols) await booksApi.addBookToPlaylist(playlistId, v.id)
        setAddOpen(false)
        toast.push(`Added ${vols.length} book${vols.length === 1 ? '' : 's'}`)
        return
      }
      const n = await db.addSeriesToPlaylist(playlistId, sid)
      setAddOpen(false)
      toast.push(n ? `Added ${n} issue${n === 1 ? '' : 's'}` : 'This playlist already has these issues')
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not add', 'err')
    } finally { setAdding(false) }
  }

  async function addToJourney(versionId: string | null, title: string) {
    if (!sid || adding) return
    if (!versionId) {
      toast.push(`“${title}” has no current version to add to`, 'err')
      return
    }
    setAdding(true)
    try {
      const res = await addSeriesToJourney(versionId, sid)
      setAddOpen(false)
      toast.push(res.asSeries
        ? `Added to “${title}” — no issues cached yet, so the series is recorded`
        : `Added ${res.added} issue${res.added === 1 ? '' : 's'} to “${title}”`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not add', 'err')
    } finally { setAdding(false) }
  }

  async function newJourneyWithSeries() {
    if (!user || !sid || adding) return
    setAdding(true)
    try {
      const res = await createJourneyFromSeries(user.id, s.name, sid)
      setAddOpen(false)
      toast.push(`Created “${s.name}” with ${res.added} ${res.added === 1 ? 'entry' : 'entries'}`)
      nav(`/journeys/${res.slug}`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not create', 'err')
    } finally { setAdding(false) }
  }

  async function newPlaylistWithSeries() {
    if (!user || !sid || adding) return
    setAdding(true)
    let createdId: string | undefined
    try {
      const pl = await db.createPlaylist(user.id, s.name, 'manual')
      createdId = pl.id
      const n = await db.addSeriesToPlaylist(pl.id, sid)
      setAddOpen(false)
      toast.push(`Created “${s.name}” with ${n} issues`)
      nav(`/playlist/${pl.id}`)
    } catch (e) {
      if (createdId) await db.deletePlaylist(createdId).catch(() => {})
      toast.push(e instanceof Error ? e.message : 'Could not create', 'err')
    } finally { setAdding(false) }
  }

  return (
    <div className="animate-rise">
      {/* ------------------------------- header ---------------------------- */}
      <div className="relative">
        <div className="relative h-[190px] w-full overflow-hidden sm:h-[240px] lg:h-[280px]">
          <Cover
            src={s.cover_url} title={s.name} slug={s.slug} shape="wide" eager
            className="!absolute !inset-0 !h-full !w-full !rounded-none scale-110 blur-xl opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-bg/40 via-bg/70 to-bg" />
        </div>

        <PageBack fallback={'/explore'} className="absolute left-4 top-3 z-10 bg-bg/80" />

        <div className="relative -mt-24 px-4 md:px-6 lg:-mt-32 lg:px-8">
          <div className="flex items-end gap-4">
            <div className="w-[104px] shrink-0 sm:w-[124px] lg:w-[148px]">
              <Cover src={s.cover_url} title={s.name} slug={s.slug} eager className="shadow-lift" />
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <h1 className="text-[21px] font-extrabold leading-tight tracking-tight sm:text-[26px] lg:text-[32px]">
                {s.name}{s.volume_year ? <span className="text-ink-3"> ({s.volume_year})</span> : null}
              </h1>
              <p className="mt-1 truncate text-[13px] text-ink-2">
                {s.publisher_name ?? 'Publisher unknown'}
                {writerNames ? ` · ${writerNames}` : ''}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {s.continuity_name ? <Tag>{s.continuity_name}</Tag> : null}
                <Tag>
                  {isBookSeries
                    ? (volumes.data?.length ? `${volumes.data.length} books` : 'Books unknown')
                    : s.issue_count != null ? `${s.issue_count} issues` : 'Issues unknown'}
                </Tag>
                <Tag>{statusLabel[(s.status ?? 'unknown') as SeriesStatus]}</Tag>
              </div>
            </div>
          </div>

          <div className="mt-4 flex gap-2">
            <Button
              variant="primary" size="lg" className="flex-1 sm:flex-none sm:px-8"
              onClick={() => (user ? setAddOpen(true) : nav('/signin'))}
            >
              <PlusIcon className="h-[18px] w-[18px]" /> Add to Library
            </Button>
            <IconButton
              label="Favourite"
              onClick={async () => {
                if (!user || !sid) { nav('/signin'); return }
                try {
                  await db.toggleFavoriteSeries(user.id, sid, true)
                  toast.push('Added to favourites')
                } catch { toast.push('Could not save', 'err') }
              }}
              className="h-12 w-12 border border-line-hi bg-surface"
            >
              <HeartIcon className="h-[19px] w-[19px]" />
            </IconButton>
          </div>
        </div>
      </div>

      {/* -------------------------------- tabs ----------------------------- */}
      <div className="mt-6 border-b border-line px-4 md:px-6 lg:px-8">
        <div className="flex gap-6">
          {([['overview', 'Overview'], ['issues', isBookSeries ? 'Books' : 'Issues'], ['related', 'Details']] as const).map(
            ([id, label]) => (
              <button
                key={id} type="button" onClick={() => setTab(id)}
                className={`focusable relative min-h-[44px] text-[14px] font-semibold transition-colors ${
                  tab === id ? 'text-ink' : 'text-ink-3 hover:text-ink-2'
                }`}
              >
                {label}
                {tab === id ? (
                  <span className="absolute inset-x-0 -bottom-px h-[2.5px] rounded-full bg-accent" />
                ) : null}
              </button>
            ),
          )}
        </div>
      </div>

      <div className="px-4 py-5 md:px-6 lg:px-8">
        {tab === 'overview' ? (
          <div className="max-w-2xl">
            {description ? (
              <p className="text-[14.5px] leading-relaxed text-ink-2">{description}</p>
            ) : (
              <p className="text-[14px] text-ink-3">
                <Unknown>No description has been recorded for this series.</Unknown>
              </p>
            )}

            <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
              <Field label="Run">{fmtRun(s.start_date, s.end_date, (s.status ?? 'unknown') as SeriesStatus)}</Field>
              <Field label="Issues">{s.issue_count ?? <Unknown />}</Field>
              <Field label="Publisher">{s.publisher_name ?? <Unknown />}</Field>
              <Field label="Universe">{s.universe_name ?? editorial?.universe ?? <Unknown />}</Field>
              <Field label="Continuity">{s.continuity_name ?? <Unknown />}</Field>
              <Field label="Data confidence">
                {confidenceLabel[(s.confidence ?? 'unknown') as Confidence]}
              </Field>
            </dl>

            {user && issueIds.length ? (
              <div className="mt-6 rounded-xl border border-line bg-elev px-4 py-3">
                <p className="text-[13px] font-semibold text-ink-2">
                  {completionLabel(prog.doneCount, totalIssues, (s.status ?? 'unknown') as SeriesStatus)}
                </p>
                <p className="mt-1 text-[12px] text-ink-3">
                  Comics and full-length books are tracked separately — they are never
                  added into one completion figure.
                </p>
              </div>
            ) : null}
          </div>
        ) : tab === 'issues' ? (
          isBookSeries ? (
            volumes.loading ? (
              <div className="skeleton h-40 rounded-xl" />
            ) : volumes.data?.length ? (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                {volumes.data.map((v) => (
                  <Link key={v.id} to={`/book/${v.slug}`} className="focusable block">
                    <Cover src={v.cover_url} title={v.title} slug={v.slug} />
                    <p className="mt-1.5 line-clamp-2 text-[12.5px] font-semibold leading-tight">{v.title}</p>
                    {v.series_position ? (
                      <p className="text-[11px] text-ink-3">Book {v.series_position}</p>
                    ) : null}
                  </Link>
                ))}
              </div>
            ) : (
              <Empty
                title="No books loaded"
                body="No book records exist for this series yet."
              />
            )
          ) : issues.loading ? (
            <div className="flex flex-col gap-2">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="skeleton h-14 rounded-xl" />
              ))}
            </div>
          ) : (issues.data?.length ?? 0) === 0 ? (
            <Empty
              title="No issues loaded"
              body={
                s.issue_count
                  ? `This series is recorded as having ${s.issue_count} issues, but none have been ingested into the database yet.`
                  : 'No issue records exist for this series, and the issue count is unknown.'
              }
            />
          ) : (
            <IssueList
              issues={issues.data as never[]}
              seriesName={s.name}
              signedIn={Boolean(user)}
              isDone={prog.isDone}
              onToggle={prog.toggle}
              onBulk={prog.setMany}
            />
          )
        ) : (
          <div className="max-w-2xl">
            <Section title="Credits">
              {credits.data?.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {credits.data.map((c, i) => (
                    <Link
                      key={i} to={`/explore?creator=${c.creators?.slug ?? ''}`}
                      className="focusable rounded-full border border-line-hi bg-surface px-3 py-1.5 text-[12.5px] text-ink-2 hover:bg-surface-hi hover:text-ink"
                    >
                      {c.creators?.name} <span className="text-ink-3">· {c.role}</span>
                    </Link>
                  ))}
                </div>
              ) : <Unknown>No credits recorded.</Unknown>}
            </Section>

            <Section title="Characters">
              {chars.data?.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {chars.data.map((c, i) => (
                    <Link
                      key={i} to={`/character/${c.characters?.slug ?? ''}`}
                      className="focusable rounded-full border border-line-hi bg-surface px-3 py-1.5 text-[12.5px] text-ink-2 hover:bg-surface-hi hover:text-ink"
                    >
                      {c.characters?.name}
                    </Link>
                  ))}
                </div>
              ) : <Unknown>No character appearances recorded.</Unknown>}
            </Section>

            <Section title="Collected editions">
              {editions.data?.length ? (
                <div className="flex flex-col gap-2">
                  {editions.data.map((e) => (
                    <div key={e.id} className="flex items-center gap-3 rounded-xl border border-line bg-elev p-2.5">
                      <div className="w-10 shrink-0">
                        <Cover src={e.cover_url} title={e.title} slug={e.slug} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-semibold">{e.title}</p>
                        <p className="truncate text-[12px] text-ink-3">
                          {e.format} · {e.isbn13 ? `ISBN ${e.isbn13}` : 'ISBN unknown'}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : <Unknown>No collected editions recorded.</Unknown>}
            </Section>

            <Section title="Sources">
              {sources.length ? (
                <ul className="flex flex-col gap-1.5">
                  {sources.map((c, i) => (
                    <li key={i} className="text-[12.5px] text-ink-3">
                      {c.url ? (
                        <a href={c.url} target="_blank" rel="noreferrer noopener"
                           className="text-ink-2 underline underline-offset-2 hover:text-ink">
                          {c.source_name}
                        </a>
                      ) : c.source_name}
                      {c.retrieved_at ? ` · retrieved ${c.retrieved_at}` : ''}
                    </li>
                  ))}
                </ul>
              ) : <Unknown>No source recorded for this record.</Unknown>}
              <p className="mt-3 flex items-start gap-2 text-[12px] leading-relaxed text-ink-3">
                <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Storyline shows what its sources actually state. Fields we could not
                verify are shown as “Unknown” rather than filled in.
              </p>
            </Section>
          </div>
        )}
      </div>

      {/* --------------------------- add to library ------------------------ */}
      <Sheet open={addOpen} onClose={() => setAddOpen(false)} title="Add this series">
        <p className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wider text-ink-3">
          Playlists
        </p>
        {playlists.data?.length ? (
          <div className="flex flex-col gap-1">
            {playlists.data.filter((p) => p.kind !== 'smart').map((p) => (
              <button
                key={p.id} type="button" disabled={adding || issues.loading} onClick={() => addToPlaylist(p.id)}
                className="focusable flex min-h-[48px] items-center gap-3 rounded-xl px-3 text-left hover:bg-white/[0.05]"
              >
                <span className="flex-1 truncate text-[14px] font-medium">{p.name}</span>
                <span className="text-[11.5px] uppercase tracking-wide text-ink-3">{p.kind}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="px-1 text-[13.5px] text-ink-3">You have no playlists yet.</p>
        )}
        <div className="mt-3">
          <Button variant="primary" className="w-full" busy={adding} disabled={issues.loading} onClick={newPlaylistWithSeries}>
            <PlusIcon className="h-4 w-4" /> New playlist from this series
          </Button>
        </div>

        <p className="mb-2 mt-5 px-1 text-[11px] font-bold uppercase tracking-wider text-ink-3">
          Journeys
        </p>
        {journeys.data?.length ? (
          <div className="flex flex-col gap-1">
            {journeys.data.map((jj) => (
              <button
                key={jj.id} type="button" disabled={adding} onClick={() => addToJourney(jj.version_id, jj.title)}
                className="focusable flex min-h-[48px] items-center gap-3 rounded-xl px-3 text-left hover:bg-white/[0.05]"
              >
                <span className="flex-1 truncate text-[14px] font-medium">{jj.title}</span>
                <span className="text-[11.5px] uppercase tracking-wide text-ink-3">journey</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="px-1 text-[13.5px] text-ink-3">
            You have no journeys of your own yet. The curated ones are read-only — copy
            one from its page to adapt it.
          </p>
        )}
        <div className="mt-3">
          <Button className="w-full" busy={adding} onClick={newJourneyWithSeries}>
            <PlusIcon className="h-4 w-4" /> New journey from this series
          </Button>
        </div>

        <p className="mt-4 border-t border-line pt-3 text-[12px] leading-relaxed text-ink-3">
          Both reference issues rather than copying them, so completing an issue here
          updates it everywhere it appears. Issues are added in number order; reorder
          them on the journey page.
        </p>
      </Sheet>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-3">{label}</dt>
      <dd className="mt-1 text-[13.5px] text-ink-2">{children}</dd>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-7">
      <h2 className="mb-2.5 text-[12px] font-bold uppercase tracking-wider text-ink-3">{title}</h2>
      <div className="text-[13.5px] text-ink-2">{children}</div>
    </section>
  )
}
