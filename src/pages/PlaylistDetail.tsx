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
import { ChevronDown, CheckIcon, TrashIcon, SparkIcon } from '@/components/Icons'
import { pct } from '@/lib/format'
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

  const playlist = useAsync(() => db.getPlaylist(id), [id])
  const rows = useAsync(() => db.resolvePlaylist(id), [id])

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

  const total = issueIds.length + bookIds.length
  const done = useMemo(
    () => [...issueIds, ...bookIds].filter((i) => prog.isDone(i)).length,
    [issueIds, bookIds, prog],
  )

  if (playlist.loading) {
    return <div className="px-4 py-6 lg:px-8"><div className="skeleton h-8 w-1/2 rounded" /></div>
  }
  if (playlist.error) return <ErrorBox error={playlist.error} retry={playlist.reload} />
  if (!playlist.data) return <Empty title="Playlist not found" />

  const p = playlist.data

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
    <div className="animate-rise px-4 pt-4 md:px-6 lg:px-8">
      {p.folder_id ? (
        <Link to={`/library?folder=${encodeURIComponent(p.folder_id)}`} className="focusable mb-3 inline-flex min-h-9 items-center gap-1 text-sm text-ink-2 hover:text-ink">
          Back to folder
        </Link>
      ) : null}
      <div className="flex items-start gap-2">
        <PageBack fallback={p.folder_id ? `/library?folder=${encodeURIComponent(p.folder_id)}` : '/library'} className="mb-3" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[23px] font-extrabold tracking-tight">{p.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {p.kind !== 'manual' ? <Tag>{p.kind}</Tag> : null}
            <span className="text-[12.5px] tnum text-ink-3">
              {total ? `${done} of ${total}` : 'Empty'}
            </span>
          </div>
        </div>
        <IconButton label="Delete playlist" onClick={() => setConfirmDelete(true)}>
          <TrashIcon className="h-[18px] w-[18px]" />
        </IconButton>
      </div>

      {total > 0 ? <div className="mt-3"><ProgressBar value={pct(done, total)} /></div> : null}

      {p.description ? (
        <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-ink-3">{p.description}</p>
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

      <div className="mt-5 pb-12">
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
                <div key={key} className="overflow-hidden rounded-xl border border-line bg-elev">
                  <div className="flex items-center gap-2.5 px-2.5 py-2.5">
                    <button
                      type="button"
                      onClick={() => setOpen((s) => {
                        const n = new Set(s)
                        if (n.has(key)) n.delete(key); else n.add(key)
                        return n
                      })}
                      aria-expanded={isOpen}
                      aria-label={isOpen ? `Collapse ${g.seriesName}` : `Expand ${g.seriesName}`}
                      className="focusable grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-white/[0.07]"
                    >
                      <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />
                    </button>

                    <div className="w-[38px] shrink-0">
                      <Cover
                        src={g.rows[0]?.r_cover_url ?? null}
                        title={g.seriesName} slug={key}
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      {g.seriesId ? (
                        <p className="truncate text-[14px] font-semibold">{g.seriesName}</p>
                      ) : (
                        <p className="truncate text-[14px] font-semibold text-ink-2">{g.seriesName}</p>
                      )}
                      <p className="text-[12px] tnum text-ink-3">
                        {g.rows.length} issue{g.rows.length === 1 ? '' : 's'} · {gDone}/{gIds.length}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => bulkGroup(g, allDone ? 'unread' : 'completed')}
                      aria-label={allDone ? `Clear ${g.seriesName}` : `Complete ${g.seriesName}`}
                      className={`focusable grid h-8 w-8 shrink-0 place-items-center rounded-full border transition-colors ${
                        allDone ? 'border-done bg-done text-black' : 'border-line-hi text-transparent hover:border-ink-3'
                      }`}
                    >
                      <CheckIcon className="h-4 w-4" strokeWidth={3} />
                    </button>
                  </div>

                  {isOpen ? (
                    <div className="border-t border-line px-2 py-1">
                      {g.rows.map((r) => {
                        const tid = r.r_issue_id ?? r.r_book_id
                        const d = tid ? prog.isDone(tid) : false
                        return (
                          <div key={`${r.r_issue_id ?? r.r_book_id}`} className="flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 hover:bg-white/[0.04]">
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
                              to={r.r_issue_id ? `/issue/${r.r_issue_id}` : '#'}
                              className="focusable min-w-0 flex-1 truncate text-[13.5px] text-ink-2 hover:text-ink"
                            >
                              {r.r_number ? `#${r.r_number}` : ''} {r.r_title ?? ''}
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
      </div>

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
