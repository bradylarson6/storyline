import { useNavigate, useParams, Link } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import { useProgress } from '@/hooks/useProgress'
import { supabase } from '@/lib/supabase'
import * as db from '@/lib/db'
import { Cover, Button, Empty, ErrorBox, Tag, Unknown, useToast } from '@/components/ui'
import { ChevronLeft, CheckIcon } from '@/components/Icons'
import { fmtDate } from '@/lib/format'
import type { DatePrecision } from '@/types/db'

export default function IssueDetail() {
  const { id = '' } = useParams()
  const { user } = useAuth()
  const nav = useNavigate()
  const toast = useToast()

  const issue = useAsync(async () => {
    const { data, error } = await supabase
      .from('readable_units')
      .select('issue_id,series_id,series_slug,series_name,number,title,issue_title,the_date,date_precision,page_count,cover_url,confidence')
      .eq('issue_id', id).maybeSingle()
    if (error) throw error
    return data
  }, [id])

  const cites = useAsync(async () => (id ? db.getCitations('issue', id) : []), [id])
  const prog = useProgress(user?.id ?? null, id ? [id] : [])

  if (issue.loading) {
    return <div className="px-4 py-6 lg:px-8"><div className="skeleton h-40 rounded-2xl" /></div>
  }
  if (issue.error) return <ErrorBox error={issue.error} retry={issue.reload} />
  if (!issue.data) return <Empty title="Issue not found" />

  const i = issue.data
  const done = prog.isDone(id)

  return (
    <div className="animate-rise px-4 pt-4 md:px-6 lg:px-8">
      <button
        type="button" onClick={() => nav(-1)} aria-label="Back"
        className="focusable -ml-1 mb-3 grid h-9 w-9 place-items-center rounded-full text-ink-2 hover:bg-white/[0.07] md:hidden"
      >
        <ChevronLeft />
      </button>

      <div className="flex gap-4">
        <div className="w-[110px] shrink-0 sm:w-[140px]">
          <Cover
            src={i.cover_url as string | null}
            title={`${i.series_name ?? ''} ${i.number ?? ''}`}
            slug={id} eager
          />
        </div>
        <div className="min-w-0 flex-1">
          {i.series_slug ? (
            <Link
              to={`/series/${i.series_slug as string}`}
              className="focusable text-[13px] font-semibold text-accent hover:underline"
            >
              {i.series_name as string}
            </Link>
          ) : null}
          <h1 className="mt-1 text-[21px] font-extrabold leading-tight tracking-tight sm:text-[26px]">
            {i.number ? `Issue #${i.number as string}` : 'Issue number unknown'}
          </h1>
          {i.issue_title ? (
            <p className="mt-1 text-[14px] text-ink-2">{i.issue_title as string}</p>
          ) : null}
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <Tag>
              {i.the_date
                ? fmtDate(i.the_date as string, (i.date_precision ?? 'unknown') as DatePrecision)
                : 'Date unknown'}
            </Tag>
            <Tag>{i.page_count ? `${i.page_count as number} pages` : 'Pages unknown'}</Tag>
          </div>

          <div className="mt-4">
            <Button
              variant={done ? 'secondary' : 'primary'}
              onClick={async () => {
                if (!user) { nav('/signin'); return }
                try { await prog.toggle(id) } catch { toast.push('Could not save', 'err') }
              }}
            >
              <CheckIcon className="h-4 w-4" />
              {done ? 'Read' : 'Mark as read'}
            </Button>
          </div>
        </div>
      </div>

      <section className="mt-8 max-w-2xl pb-12">
        <h2 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-3">Sources</h2>
        {cites.data?.length ? (
          <ul className="flex flex-col gap-1.5">
            {cites.data.map((c, n) => (
              <li key={n} className="text-[12.5px] text-ink-3">
                {c.url ? (
                  <a href={c.url} target="_blank" rel="noreferrer noopener"
                     className="text-ink-2 underline underline-offset-2 hover:text-ink">
                    {c.source_name}
                  </a>
                ) : c.source_name}
              </li>
            ))}
          </ul>
        ) : <Unknown>No source recorded for this issue.</Unknown>}
      </section>
    </div>
  )
}
