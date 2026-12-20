import { PageBack } from '@/components/PageBack'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import { useProgress } from '@/hooks/useProgress'
import * as db from '@/lib/db'
import {
  Cover, Button, Empty, ErrorBox, ProgressBar, Tag, useToast, Sheet, IconButton,
} from '@/components/ui'
import { ChevronDown, CheckIcon, TrashIcon, SparkIcon, ListIcon, ChevronIcon, PlayIcon, RouteIcon, PlusIcon } from '@/components/Icons'
import { PlaylistJourneys } from '@/components/PlaylistJourneys'
import { pct, plural } from '@/lib/format'
import type { ResolvedRow } from '@/lib/db'

interface Group {
  seriesId: string | null
  seriesName: string
  rows: ResolvedRow[]
  firstPos: number
}

/**
 * Playlist detail.
 *
 * Keep consecutive series together while preserving the canonical sequence.
 * A crossover can return to the same series in a later group.
 */
export default function PlaylistDetail() {
  const { id = '' } = useParams()
  const { user } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [orderingJourneys, setOrderingJourneys] = useState(false)
  const [addJourneyOpen, setAddJourneyOpen] = useState(false)
  const [pickedJourney, setPickedJourney] = useState('')
  const [working, setWorking] = useState(false)

  const playlist = useAsync(() => db.getPlaylist(id), [id])
  const rows = useAsync(() => db.resolvePlaylist(id), [id])

  // Playlist -> Journeys -> Issues. The journeys are referenced, never copied,
  // so one of them can sit in several playlists and still have one reading
  // position per issue.
  const journeys = useAsync(() => db.listPlaylistJourneys(id), [id])
  // Aggregate progress comes from the server, over DISTINCT issues across the
  // playlist's own entries and every journey in it: summing the per-journey
  // numbers would count a crossover issue twice.
  const rollup = useAsync(
    () => (user ? db.getPlaylistProgress(id) : Promise.resolve(null)),
    [id, user?.id],
  )

  // Journeys this playlist does not already hold: the caller's own, plus any
  // curated one they have saved. Offering the other 10 curated orders here
  // would be a browse surface, and Journeys already is one.
  const addable = useAsync(async () => {
    if (!addJourneyOpen || !user) return []
    const [all, saved] = await Promise.all([db.listJourneys(), db.listUserJourneys()])
    const savedIds = new Set(saved.map((row) => row.journey_id))
    const held = new Set((journeys.data ?? []).map((row) => row.journey_id))
    return all.filter((journey) =>
      !held.has(journey.id) && (journey.user_id === user.id || savedIds.has(journey.id)))
  }, [addJourneyOpen, user?.id, journeys.data])

  const smart = playlist.data?.kind === 'smart' || playlist.data?.kind === 'hybrid'
  const rules = useAsync(() => smart ? db.getSmartRules(id) : Promise.resolve(null), [id, smart])

  const issueIds = useMemo(
    () => (rows.data ?? []).map((r) => r.r_issue_id).filter(Boolean) as string[],
    [rows.data],
  )
  const bookIds = useMemo(
    () => (rows.data ?? []).map((r) => r.r_book_id).filter(Boolean) as string[],
    [rows.data],
  )
  const prog = useProgress(user?.id ?? null, issueIds, bookIds)

  const groups = useMemo<Group[]>(() => {
    const runs: Group[] = []
    for (const row of rows.data ?? []) {
      const last = runs[runs.length - 1]
      if (last && last.seriesId === row.r_series_id) last.rows.push(row)
      else runs.push({
        seriesId: row.r_series_id,
        seriesName: row.r_series_name || 'Books and one-offs',
        rows: [row],
        firstPos: Number(row.r_pos),
      })
    }
    return runs
  }, [rows.data])

  const directTotal = issueIds.length + bookIds.length
  const directDone = useMemo(
    () => [...issueIds, ...bookIds].filter((i) => prog.isDone(i)).length,
    [issueIds, bookIds, prog],
  )
  const journeyRows = journeys.data ?? []
  // With journeys in the playlist the honest total is the server's distinct
  // count; without them the local one is the same number and needs no wait.
  const total = journeyRows.length && rollup.data ? rollup.data.trackable : directTotal
  const done = journeyRows.length && rollup.data ? rollup.data.done : directDone

  async function refreshProgress() {
    rollup.reload()
    journeys.reload()
  }

  async function addJourney(journeyId: string) {
    if (!journeyId || working) return
    setWorking(true)
    try {
      await db.attachJourneyToPlaylist(id, journeyId)
      setAddJourneyOpen(false)
      setPickedJourney('')
      journeys.reload(); rollup.reload()
      toast.push('Journey added — its reading progress came with it')
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not add the journey', 'err')
    } finally { setWorking(false) }
  }

  if (playlist.loading) {
    return <div className="px-4 py-6 lg:px-8"><div className="skeleton h-8 w-1/2 rounded" /></div>
  }
  if (playlist.error) return <ErrorBox error={playlist.error} retry={playlist.reload} />
  if (!playlist.data) return <Empty title="Playlist not found" />

  const p = playlist.data
  const progress = pct(done, total)
  const nextIssue = (rows.data ?? []).find((row) => row.r_issue_id && !prog.isDone(row.r_issue_id))
  const coverRows = (rows.data ?? []).filter((row) => row.r_cover_url)
  const artwork = [...new Set([p.cover_url, ...coverRows.map((row) => row.r_cover_url)].filter(Boolean) as string[])].slice(0, 3)
  const sectionLabel = p.kind === 'manual' ? 'Playlist' : p.kind === 'smart' ? 'Smart playlist' : 'Hybrid playlist'
  const libraryPath = p.folder_id ? `/library?folder=${encodeURIComponent(p.folder_id)}` : '/library'
  const nextLabel = nextIssue?.r_number
    ? `${nextIssue.r_series_name ?? 'Issue'} #${nextIssue.r_number}`
    : nextIssue?.r_title

  async function bulkGroup(g: Group, status: 'completed' | 'unread') {
    const ids = g.rows.map((r) => r.r_issue_id).filter(Boolean) as string[]
    if (!ids.length) return
    try {
      await prog.setMany(ids, status)
      toast.push(status === 'completed'
        ? `Marked ${ids.length} read in ${g.seriesName}`
        : `Cleared ${ids.length} in ${g.seriesName}`)
    } catch { toast.push('Could not save', 'err') }
  }

  return (
    <div className="animate-rise mx-auto max-w-6xl px-4 pt-3 md:px-6 lg:px-9 lg:pt-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <PageBack fallback={libraryPath} />
        <IconButton label="Delete playlist" onClick={() => setConfirmDelete(true)}>
          <TrashIcon className="h-[18px] w-[18px]" />
        </IconButton>
      </div>

      <header className="playlist-hero grid items-center gap-4 overflow-hidden rounded-2xl border border-line p-4 sm:gap-6 sm:p-6 lg:p-8"
        data-artwork={artwork.length > 0}>
        {artwork.length ? (
          <div aria-hidden="true" className="playlist-cover-stack" data-count={artwork.length}>
            {artwork.map((url, index) => (
              <Cover key={url} src={url} title={p.name} slug={p.id}
                eager={index === 0} className="playlist-stack-cover !rounded-md" />
            ))}
          </div>
        ) : null}
        <div className="min-w-0">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink-2">
            <ListIcon className="h-4 w-4 text-accent" /> {sectionLabel}
          </p>
          <h1 className="story-detail-title break-words font-extrabold text-ink">{p.name}</h1>
          {p.description ? <p className="mt-2 max-w-lg text-sm leading-relaxed text-ink-2">{p.description}</p> : null}
          {total ? (
            <div className="mt-4 max-w-sm">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs font-medium text-ink-2">
                <span>{done} of {total} read</span><span className="tnum">{progress}%</span>
              </div>
              <ProgressBar value={progress} />
            </div>
          ) : null}
        </div>
      </header>

      {nextIssue && !prog.loading ? (
        <Link to={`/issue/${nextIssue.r_issue_id}`} className="focusable playlist-next mt-3 flex min-h-16 items-center gap-3 rounded-xl border border-line px-3.5 py-2.5 sm:px-4">
          <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent text-white">
            <PlayIcon className="ml-0.5 h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <span className="block text-xs font-semibold text-ink-2">{done ? 'Continue reading' : 'Start reading'}</span>
            <span className="block truncate text-sm font-bold text-ink">{nextLabel || 'Open issue'}</span>
          </div>
          <ChevronIcon className="h-4 w-4 shrink-0 text-accent" />
        </Link>
      ) : null}

      {smart && !rules.loading && !rules.error && !rules.data?.definition?.rules?.length ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-elev p-3">
          <p className="text-sm text-ink-2">This playlist has no rules. Choose filters to control what it includes.</p>
          <Link to="/explore" state={{ playlistSetup: { name: p.name, kind: p.kind, folderId: p.folder_id, playlistId: p.id } }}
            className="focusable inline-flex min-h-10 items-center rounded-lg bg-surface px-3 text-sm font-semibold text-ink hover:bg-surface-hi">
            Set up rules
          </Link>
        </div>
      ) : null}

      {rows.error ? <ErrorBox error={rows.error} retry={rows.reload} /> : null}
      {journeys.error ? <ErrorBox error={journeys.error} retry={journeys.reload} /> : null}

      {/* ----------------------------- journeys ---------------------------- */}
      <section aria-labelledby="playlist-journeys" className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="playlist-journeys" className="text-lg font-bold tracking-tight">
            Journeys
            {journeyRows.length ? (
              <span className="ml-2 text-xs font-semibold text-ink-3">{journeyRows.length}</span>
            ) : null}
          </h2>
          <div className="flex items-center gap-2">
            {journeyRows.length > 1 ? (
              <Button size="sm" variant={orderingJourneys ? 'primary' : 'secondary'}
                onClick={() => setOrderingJourneys((v) => !v)}>
                {orderingJourneys ? 'Done' : 'Edit'}
              </Button>
            ) : null}
            <Button size="sm" onClick={() => { setPickedJourney(''); setAddJourneyOpen(true) }}>
              <PlusIcon className="h-3.5 w-3.5" /> Add
            </Button>
          </div>
        </div>

        {journeys.loading && !journeys.data ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 2 }).map((_, i) => <div key={i} className="skeleton h-[76px] rounded-xl" />)}
          </div>
        ) : journeyRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line-hi px-4 py-5 text-center">
            <RouteIcon className="mx-auto h-6 w-6 text-ink-3" />
            <p className="mt-2 text-[13.5px] font-semibold">No journeys in this playlist</p>
            <p className="mx-auto mt-1 max-w-sm text-[12.5px] leading-relaxed text-ink-3">
              A journey is one storyline in reading order. Add an existing one — it keeps
              its reading progress — or paste a whole playlist of them at once.
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <Button size="sm" onClick={() => { setPickedJourney(''); setAddJourneyOpen(true) }}>
                Add a journey
              </Button>
              <Link to="/import"
                className="focusable inline-flex h-8 items-center rounded-lg border border-line-hi bg-surface px-3 text-[12.5px] font-semibold hover:bg-surface-hi">
                Import from a paste
              </Link>
            </div>
          </div>
        ) : (
          <>
            <PlaylistJourneys
              playlistId={id}
              userId={user?.id ?? ''}
              journeys={journeyRows}
              editing={orderingJourneys}
              onReorder={async (ids) => {
                try {
                  await db.reorderPlaylistJourneys(id, ids)
                  journeys.reload()
                } catch (e) {
                  toast.push(e instanceof Error ? e.message : 'Could not save the new order', 'err')
                  throw e
                }
              }}
              onDetach={async (journeyId) => {
                try {
                  await db.detachJourneyFromPlaylist(id, journeyId)
                  journeys.reload(); rollup.reload()
                  toast.push('Removed from this playlist — the journey itself is untouched')
                } catch (e) {
                  toast.push(e instanceof Error ? e.message : 'Could not remove', 'err')
                }
              }}
              onProgressChanged={refreshProgress}
            />
            {orderingJourneys ? (
              <p className="mt-2 text-[12px] leading-relaxed text-ink-3">
                Drag the handle, or focus it and use the arrow keys, to reorder. Removing a
                journey here only takes it out of this playlist: the journey, and every issue
                you have read in it, stay exactly as they are.
              </p>
            ) : null}
          </>
        )}
      </section>

      {directTotal > 0 || journeyRows.length === 0 ? (
      <section aria-labelledby="playlist-order" className="mt-6 pb-12">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="playlist-order" className="text-lg font-bold tracking-tight">
            {journeyRows.length ? 'Also in this playlist' : 'Reading order'}
          </h2>
          {directTotal > 0 ? <span className="text-xs text-ink-2">{plural(directTotal, 'entry', 'entries')}</span> : null}
        </div>
        {rows.loading ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 5 }).map((_, i) => <div key={i} className="skeleton h-16 rounded-xl" />)}
          </div>
        ) : groups.length === 0 ? (
          <Empty
            icon={p.kind !== 'manual' ? <SparkIcon className="h-7 w-7" /> : undefined}
            title={p.kind === 'manual' ? 'Nothing here yet' : 'No rules match'}
            body={
              p.kind === 'manual'
                ? 'Add a series from its page to start filling this playlist.'
                : 'This smart playlist has no rules yet, or nothing in the catalog matches them.'
            }
            action={<Button variant="primary" onClick={() => nav('/explore')}>Browse Explore</Button>}
          />
        ) : (
          <div className="flex flex-col gap-2">
            {groups.map((g) => {
              const key = `${g.seriesId ?? '__loose__'}:${g.firstPos}`
              const isOpen = open.has(key)
              const gIds = g.rows.map((r) => r.r_issue_id ?? r.r_book_id).filter(Boolean) as string[]
              const gDone = gIds.filter((i) => prog.isDone(i)).length
              const allDone = gIds.length > 0 && gDone === gIds.length

              return (
                <div key={key} className="overflow-hidden rounded-xl border border-line bg-elev transition-colors hover:border-line-hi">
                  <div className="flex items-center gap-1.5 px-2.5 py-2 sm:gap-3 sm:px-3.5">
                    <button
                      type="button"
                      onClick={() => setOpen((s) => {
                        const n = new Set(s)
                        if (n.has(key)) n.delete(key); else n.add(key)
                        return n
                      })}
                      aria-expanded={isOpen}
                      aria-label={isOpen ? `Collapse ${g.seriesName}` : `Expand ${g.seriesName}`}
                      className="focusable flex min-w-0 flex-1 items-center gap-2 rounded-lg py-1.5 text-left hover:bg-white/[0.04] sm:gap-3"
                    >
                      <ChevronDown className={`mx-1 h-4 w-4 shrink-0 text-ink-2 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />
                      <span className="w-10 shrink-0 sm:w-11">
                        <Cover src={g.rows.find((row) => row.r_cover_url)?.r_cover_url ?? null}
                          title={g.seriesName} slug={key} className="!rounded-md" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block line-clamp-2 text-sm font-semibold text-ink">{g.seriesName}</span>
                        <span className="block text-xs tnum text-ink-3">
                          {plural(g.rows.length, 'entry', 'entries')} · {gDone} read
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => bulkGroup(g, allDone ? 'unread' : 'completed')}
                      aria-label={allDone ? `Clear ${g.seriesName}` : `Complete ${g.seriesName}`}
                      className={`focusable m-1 grid h-9 w-9 shrink-0 place-items-center rounded-full border transition-colors ${
                        allDone ? 'border-done bg-done text-black' : 'border-line-hi text-transparent hover:border-ink-3'
                      }`}
                    >
                      <CheckIcon className="h-4 w-4" strokeWidth={3} />
                    </button>
                  </div>

                  {isOpen ? (
                    <div className="divide-y divide-line border-t border-line bg-bg/35 px-3">
                      {g.rows.map((r) => {
                        const tid = r.r_issue_id ?? r.r_book_id
                        const d = tid ? prog.isDone(tid) : false
                        const issueNumber = r.r_number ? `#${r.r_number}` : ''
                        const syntheticTitle = `${r.r_series_name ?? ''} ${issueNumber}`.trim()
                        const issueTitle = r.r_title === syntheticTitle ? '' : r.r_title
                        return (
                          <div key={`${r.r_issue_id ?? r.r_book_id}`} className="flex min-h-12 items-center gap-2 px-1.5 py-1 hover:bg-white/[0.04]">
                            <button
                              type="button"
                              onClick={async () => {
                                if (!tid) return
                                try { await prog.toggle(tid, r.r_issue_id ? 'issue' : 'book') }
                                catch { toast.push('Could not save', 'err') }
                              }}
                              aria-pressed={d}
                              aria-label={d ? 'Mark unread' : 'Mark read'}
                              className={`focusable grid h-6 w-6 shrink-0 place-items-center rounded-md border ${
                                d ? 'border-done bg-done text-black' : 'border-line-hi text-transparent hover:border-ink-3'
                              }`}
                            >
                              <CheckIcon className="h-3 w-3" strokeWidth={3} />
                            </button>
                            <Link
                              to={r.r_issue_id ? `/issue/${r.r_issue_id}` : r.r_book_id ? `/book/${r.r_book_id}` : '#'}
                              className="focusable min-w-0 flex-1 text-sm text-ink-2 hover:text-ink"
                            >
                              {issueNumber ? <span className="mr-2 font-semibold text-ink">{issueTitle ? issueNumber : `Issue ${issueNumber}`}</span> : null}{issueTitle}
                            </Link>
                            {r.r_source === 'smart' ? <Tag>rule</Tag> : null}
                          </div>
                        )
                      })}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </section>
      ) : <div className="pb-12" />}

      {/* --------------------------- add a journey -------------------------- */}
      <Sheet
        open={addJourneyOpen} onClose={() => setAddJourneyOpen(false)} title="Add a journey"
        footer={
          <>
            <Button onClick={() => setAddJourneyOpen(false)}>Cancel</Button>
            <Button variant="primary" busy={working} disabled={!pickedJourney}
              onClick={() => addJourney(pickedJourney)}>Add</Button>
          </>
        }
      >
        {addable.error ? <ErrorBox error={addable.error} retry={addable.reload} />
          : addable.loading ? (
            <p role="status" className="text-sm text-ink-2">Loading your journeys…</p>
          ) : addable.data?.length ? (
            <div className="flex flex-col gap-1.5">
              {addable.data.map((journey) => (
                <button
                  key={journey.id} type="button" onClick={() => setPickedJourney(journey.id)}
                  aria-pressed={pickedJourney === journey.id}
                  className={`focusable flex min-h-[52px] items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors ${
                    pickedJourney === journey.id ? 'border-accent/60 bg-accent/10' : 'border-line-hi bg-surface'
                  }`}
                >
                  <span className="w-8 shrink-0">
                    <Cover src={journey.cover_url} title={journey.title} slug={journey.id} className="!rounded" />
                  </span>
                  <span className="min-w-0 flex-1 text-[13.5px] font-semibold leading-snug">{journey.title}</span>
                  {!journey.user_id ? <Tag>Curated</Tag> : null}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-sm leading-relaxed text-ink-2">
              Every journey you have is already in this playlist. Create one by pasting a
              reading order, or add a curated one to your Library first.
            </p>
          )}
        <p className="mt-4 border-t border-line pt-3 text-[12px] leading-relaxed text-ink-3">
          Adding a journey here does not copy it. It can be in several playlists at once, and
          an issue you read in one of them is read in all of them.
        </p>
      </Sheet>

      <Sheet
        open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete playlist?"
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                try {
                  await db.deletePlaylist(id)
                  toast.push('Playlist deleted')
                  nav('/library')
                } catch { toast.push('Could not delete', 'err') }
              }}
            >
              Delete
            </Button>
          </>
        }
      >
        <p className="text-[13.5px] leading-relaxed text-ink-2">
          “{p.name}” will be removed. Your reading progress is not affected — it is
          stored against the issues themselves, not this playlist.
        </p>
      </Sheet>
    </div>
  )
}
