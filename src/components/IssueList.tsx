import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cover, Button, ProgressBar, Unknown, useToast } from './ui'
import { CheckIcon, ChevronDown } from './Icons'
import { fmtDate, pct } from '@/lib/format'
import type { DatePrecision, ReadingStatus } from '@/types/db'

export interface IssueRowData {
  issue_id: string
  number: string | null
  number_sort?: number | null
  title?: string | null
  issue_title?: string | null
  the_date?: string | null
  date_precision?: string | null
  cover_url?: string | null
  page_count?: number | null
}

export function IssueRow({
  issue, done, onToggle, seriesName, showCover = true, index,
}: {
  issue: IssueRowData
  done: boolean
  onToggle: () => void
  seriesName?: string | null
  showCover?: boolean
  index?: number
}) {
  const label = issue.number ? `Issue #${issue.number}` : 'Issue number unknown'
  const sub = issue.issue_title || (issue.title !== seriesName ? issue.title : null)
  return (
    <div className="group flex items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-white/[0.04]">
      {/* The box stays 26px; the TAP TARGET is 44, because marking issues read
          is the thing this app is for and it is done with a thumb, dozens of
          times in a row, next to a link that navigates away if missed. */}
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={done}
        aria-label={done ? `Mark ${label} unread` : `Mark ${label} read`}
        className="focusable -my-1.5 -ml-1 grid h-11 w-11 shrink-0 place-items-center rounded-lg sm:-ml-0.5 sm:h-9 sm:w-9"
      >
        <span
          className={`grid h-[26px] w-[26px] place-items-center rounded-md border transition-colors ${
            done
              ? 'border-done bg-done text-black'
              : 'border-line-hi text-transparent group-hover:border-ink-3'
          }`}
        >
          <CheckIcon className="h-3.5 w-3.5" strokeWidth={3} />
        </span>
      </button>

      {index != null ? (
        <span className="w-5 shrink-0 text-right text-[12px] tnum font-semibold text-ink-3">{index}</span>
      ) : null}

      {showCover ? (
        <Link to={`/issue/${issue.issue_id}`} className="focusable w-[38px] shrink-0">
          <Cover
            src={issue.cover_url ?? null}
            title={`${seriesName ?? ''} ${issue.number ?? ''}`.trim() || 'Issue'}
            slug={issue.issue_id}
          />
        </Link>
      ) : null}

      <Link to={`/issue/${issue.issue_id}`} className="focusable min-w-0 flex-1">
        <p className={`truncate text-[14px] font-semibold ${done ? 'text-ink-3' : 'text-ink'}`}>
          {label}
        </p>
        <p className="truncate text-[12px] text-ink-3">
          {sub ? sub : issue.the_date
            ? fmtDate(issue.the_date, (issue.date_precision ?? 'unknown') as DatePrecision)
            : <Unknown>Date unknown</Unknown>}
        </p>
      </Link>
    </div>
  )
}

/**
 * Issue list with bulk controls.
 *
 * "Mark all through #X" is the control that makes a 100-issue run usable:
 * tap an issue's row menu, and every issue up to and including it is completed
 * in one write. Progress lives in reading_progress, so it is instantly true in
 * every other view that references the same issues.
 */
export function IssueList({
  issues, isDone, onToggle, onBulk, seriesName, signedIn, numbered,
}: {
  issues: IssueRowData[]
  isDone: (id: string) => boolean
  onToggle: (id: string) => void | Promise<void>
  onBulk: (ids: string[], status: ReadingStatus) => void | Promise<void>
  seriesName?: string | null
  signedIn: boolean
  numbered?: boolean
}) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [through, setThrough] = useState<string>('')

  const doneIds = useMemo(() => issues.filter((i) => isDone(i.issue_id)), [issues, isDone])
  const doneCount = doneIds.length

  async function guard(fn: () => Promise<void> | void) {
    if (!signedIn) { toast.push('Sign in to track reading', 'err'); return }
    setBusy(true)
    try { await fn() } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not save', 'err')
    } finally { setBusy(false) }
  }

  async function markThrough() {
    const idx = issues.findIndex((i) => i.issue_id === through)
    if (idx < 0) return
    const ids = issues.slice(0, idx + 1).map((i) => i.issue_id)
    await guard(async () => {
      await onBulk(ids, 'completed')
      toast.push(`Marked ${ids.length} issue${ids.length === 1 ? '' : 's'} read`)
    })
    setThrough('')
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 px-2">
        <span className="text-[13px] font-semibold tnum text-ink-2">
          {doneCount} of {issues.length} issues read
        </span>
        <span className="text-[13px] tnum text-ink-3">{pct(doneCount, issues.length)}%</span>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            size="sm" busy={busy} className="h-10 sm:h-8"
            onClick={() => guard(async () => {
              await onBulk(issues.map((i) => i.issue_id), 'completed')
              toast.push(`Marked all ${issues.length} read`)
            })}
          >
            Complete all
          </Button>
          {doneCount > 0 ? (
            <Button
              size="sm" variant="ghost" busy={busy} className="h-10 sm:h-8"
              onClick={() => guard(async () => {
                await onBulk(doneIds.map((i) => i.issue_id), 'unread')
                toast.push('Progress cleared')
              })}
            >
              Reset
            </Button>
          ) : null}
        </div>
      </div>

      <div className="mb-4 px-2">
        <ProgressBar value={pct(doneCount, issues.length)} />
      </div>

      {issues.length > 4 ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-elev px-3 py-2.5">
          <label htmlFor="markthrough" className="text-[12.5px] font-medium text-ink-2">
            Mark all read through
          </label>
          <div className="relative">
            <select
              id="markthrough" value={through} onChange={(e) => setThrough(e.target.value)}
              className="focusable h-11 appearance-none rounded-lg border border-line-hi bg-surface pl-3 pr-7 text-[12.5px] font-semibold text-ink sm:h-8 sm:pl-2.5"
            >
              <option value="">Choose an issue…</option>
              {issues.map((i) => (
                <option key={i.issue_id} value={i.issue_id}>
                  #{i.number ?? '?'}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
          </div>
          <Button size="sm" variant="primary" disabled={!through} busy={busy} onClick={markThrough}
            className="h-11 sm:h-8">
            Apply
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col">
        {issues.map((i, n) => (
          <IssueRow
            key={i.issue_id}
            issue={i}
            seriesName={seriesName}
            done={isDone(i.issue_id)}
            index={numbered ? n + 1 : undefined}
            onToggle={() => guard(() => onToggle(i.issue_id))}
          />
        ))}
      </div>
    </div>
  )
}
