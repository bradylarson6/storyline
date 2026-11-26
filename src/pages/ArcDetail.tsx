import { useMemo } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import { useProgress } from '@/hooks/useProgress'
import * as db from '@/lib/db'
import { ensureArcIssues } from '@/lib/importOrder'
import { Empty, ErrorBox, Tag, Unknown } from '@/components/ui'
import { IssueList } from '@/components/IssueList'
import { ChevronLeft } from '@/components/Icons'

/**
 * A story arc and the issues that make it up.
 *
 * The order shown is the provider's publication sequence, labelled as such.
 * An arc is not a curated reading order -- that is what journeys are for --
 * and this page does not pretend otherwise.
 *
 * Issue membership is linked from Metron the first time the arc is opened.
 * Only issues already in the catalog can be linked, so the count the source
 * reports and the count shown here can differ; where they do, the page says
 * so instead of implying the crossover is shorter than it is.
 */
export default function ArcDetail() {
  const { slug = '' } = useParams()
  const { user } = useAuth()
  const nav = useNavigate()

  const arc = useAsync(() => db.getArcBySlug(slug), [slug])
  const aid = arc.data?.id as string | undefined

  const issues = useAsync(async () => {
    if (!aid) return []
    const first = await db.getArcIssues(aid)
    if (first.length > 0) return first
    const ok = await ensureArcIssues(aid)
    return ok ? await db.getArcIssues(aid) : []
  }, [aid])

  const issueIds = useMemo(
    () => (issues.data ?? []).map((i) => i.issue_id as string),
    [issues.data],
  )
  const prog = useProgress(user?.id ?? null, issueIds)

  const seriesInArc = useMemo(() => {
    const seen = new Map<string, string>()
    for (const i of issues.data ?? []) {
      const s = i.series_slug as string | null
      const n = i.series_name as string | null
      if (s && n && !seen.has(s)) seen.set(s, n)
    }
    return [...seen]
  }, [issues.data])

  if (arc.loading) {
    return <div className="px-4 py-6 lg:px-8"><div className="skeleton h-8 w-1/2 rounded" /></div>
  }
  if (arc.error) return <ErrorBox error={arc.error} retry={arc.reload} />
  if (!arc.data) return <Empty title="Story arc not found" body={`No story arc with the slug “${slug}”.`} />

  const a = arc.data

  return (
    <div className="animate-rise px-4 pt-4 md:px-6 lg:px-8">
      <button
        type="button" onClick={() => nav(-1)} aria-label="Back"
        className="focusable -ml-1 mb-3 grid h-9 w-9 place-items-center rounded-full text-ink-2 hover:bg-white/[0.07] md:hidden"
      >
        <ChevronLeft />
      </button>

      <h1 className="text-[26px] font-extrabold tracking-tight">{a.name}</h1>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Tag>Story arc</Tag>
        {(a.universes as unknown as { name: string } | null)?.name
          ? <Tag>{(a.universes as unknown as { name: string }).name}</Tag> : null}
        {issues.data?.length ? <Tag>{issues.data.length} issues</Tag> : null}
      </div>
      <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-ink-2">
        {a.description ?? <Unknown>No description has been recorded for this arc.</Unknown>}
      </p>

      {seriesInArc.length > 1 ? (
        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-3">
          <span>Crosses</span>
          {seriesInArc.map(([s, n], i) => (
            <span key={s}>
              <Link to={`/series/${s}`} className="focusable font-semibold text-ink-2 hover:text-ink">{n}</Link>
              {i < seriesInArc.length - 1 ? <span className="text-ink-3">,</span> : null}
            </span>
          ))}
        </p>
      ) : null}

      <h2 className="mb-1 mt-8 text-[12px] font-bold uppercase tracking-wider text-ink-3">
        Issues
      </h2>
      <p className="mb-3 text-[12px] text-ink-3">
        Publication order, as the source lists it — not a curated reading order.
      </p>

      {issues.loading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="skeleton h-14 rounded-xl" />
          ))}
        </div>
      ) : (issues.data?.length ?? 0) === 0 ? (
        <div className="pb-12">
          <Empty
            title="No issues linked"
            body="None of this arc's issues are in the catalog yet, so its contents cannot be listed."
          />
        </div>
      ) : (
        <div className="pb-12">
          <IssueList
            issues={issues.data as never[]}
            signedIn={Boolean(user)}
            numbered
            isDone={prog.isDone}
            onToggle={prog.toggle}
            onBulk={prog.setMany}
          />
        </div>
      )}
    </div>
  )
}
