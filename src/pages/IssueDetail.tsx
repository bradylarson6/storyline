import { useNavigate, useParams, Link } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import { useProgress } from '@/hooks/useProgress'
import { supabase } from '@/lib/supabase'
import * as db from '@/lib/db'
import { Cover, Button, Empty, ErrorBox, useToast } from '@/components/ui'
import { ChevronLeft, CheckIcon, ListIcon, ChevronIcon } from '@/components/Icons'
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
    <div className="animate-rise mx-auto max-w-5xl px-4 pb-12 pt-5 md:px-6 lg:px-8">
      <button
        type="button" onClick={() => nav(-1)} aria-label="Back"
        className="focusable -ml-1 mb-3 grid h-9 w-9 place-items-center rounded-full text-ink-2 hover:bg-white/[0.07] md:hidden"
      >
        <ChevronLeft />
      </button>

      <div className="grid grid-cols-[minmax(90px,30%)_minmax(0,1fr)] items-center gap-x-4 gap-y-5 border-y border-line bg-elev/50 p-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-x-6 sm:p-5 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <div className="self-start sm:row-span-2">
          <Cover
            src={i.cover_url as string | null}
            title={`${i.series_name ?? ''} ${i.number ?? ''}`}
            slug={id} eager className="journey-artwork !rounded-lg"
          />
        </div>
        <div className="min-w-0 sm:self-end">
          {i.series_slug ? (
            <Link
              to={`/series/${i.series_slug as string}`}
              className="focusable text-[13px] font-semibold text-accent hover:underline"
            >
              {i.series_name as string}
            </Link>
          ) : null}
          <h1 className="mt-1 text-2xl font-extrabold leading-tight tracking-tight sm:text-4xl">
            {i.number ? `Issue #${i.number as string}` : 'Issue number unknown'}
          </h1>
          {i.issue_title ? (
            <p className="mt-1 text-[14px] text-ink-2">{i.issue_title as string}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-2">
            {i.the_date ? (
              <span>{fmtDate(i.the_date as string, (i.date_precision ?? 'unknown') as DatePrecision)}</span>
            ) : null}
            {i.page_count ? <span>{i.page_count as number} pages</span> : null}
          </div>
        </div>

        <div className="col-span-2 flex flex-wrap gap-2 sm:col-start-2 sm:col-span-1 sm:self-start">
          <Button
            variant={done ? 'secondary' : 'primary'}
            onClick={async () => {
              if (!user) { nav('/signin', { state: { from: `/issue/${id}` } }); return }
              try { await prog.toggle(id) } catch { toast.push('Could not save', 'err') }
            }}
          >
            <CheckIcon className="h-4 w-4" />
            {done ? 'Read' : 'Mark as read'}
          </Button>
        </div>
      </div>

      <Link to="/import" className="focusable mt-5 flex min-h-16 items-center gap-3 rounded-lg border border-line px-4 py-3 hover:bg-surface">
        <ListIcon className="h-5 w-5 shrink-0 text-accent" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">Create a reading order</span>
          <span className="block text-xs text-ink-2">Paste a list of comics to build a journey or playlist.</span>
        </span>
        <ChevronIcon className="h-4 w-4 shrink-0 text-ink-3" />
      </Link>

      {cites.data?.length ? <section className="mt-7 max-w-2xl">
        <h2 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-3">Sources</h2>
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
      </section> : null}
    </div>
  )
}
