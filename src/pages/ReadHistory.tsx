import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PageBack } from '@/components/PageBack'
import { Button, Cover, Empty, ErrorBox } from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import { supabase } from '@/lib/supabase'

const PAGE_SIZE = 30
const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

export default function ReadHistory() {
  const { user } = useAuth()
  const [page, setPage] = useState(0)
  const history = useAsync(async () => {
    if (!user) return { items: [], more: false }
    const offset = page * PAGE_SIZE
    const { data, error } = await supabase.from('reading_progress')
      .select('id,issue_id,book_id,completed_at,updated_at').eq('user_id', user.id).eq('status', 'completed')
      .order('completed_at', { ascending: false, nullsFirst: false }).order('updated_at', { ascending: false }).order('id')
      .range(offset, offset + PAGE_SIZE)
    if (error) throw error
    const rows = (data ?? []).slice(0, PAGE_SIZE)
    const ids = rows.flatMap((row) => row.issue_id ? [row.issue_id] : [])
    const bookIds = rows.flatMap((row) => row.book_id ? [row.book_id] : [])
    const [issues, books] = await Promise.all([
      ids.length ? supabase.from('readable_units').select('issue_id,series_name,number,issue_title,cover_url').in('issue_id', ids)
        : Promise.resolve({ data: [], error: null }),
      bookIds.length ? supabase.from('books').select('id,title').in('id', bookIds)
        : Promise.resolve({ data: [], error: null }),
    ])
    if (issues.error) throw issues.error
    if (books.error) throw books.error
    const byIssue = new Map((issues.data ?? []).map((issue) => [issue.issue_id, issue]))
    const byBook = new Map((books.data ?? []).map((book) => [book.id, book]))
    return {
      more: (data?.length ?? 0) > PAGE_SIZE,
      items: rows.map((row) => ({
        ...row, issue: byIssue.get(row.issue_id), book: byBook.get(row.book_id),
      })),
    }
  }, [user?.id, page])

  return (
    <div className="mx-auto max-w-3xl px-4 pb-12 pt-4 md:px-6">
      <PageBack fallback="/library" className="mb-2" />
      <h1 className="text-3xl font-extrabold tracking-tight">Read history</h1>
      {history.loading ? <p role="status" className="mt-5 text-sm text-ink-2">Loading completed reading…</p>
        : history.error ? <ErrorBox error={history.error} retry={history.reload} />
        : history.data?.items.length ? (
          <ul className="mt-5 divide-y divide-line border-y border-line">
            {history.data.items.map(({ id, issue_id, issue, book, completed_at, updated_at }) => {
              const title = issue?.series_name ?? book?.title ?? 'Completed item'
              const date = new Date(completed_at ?? updated_at)
              const content = (
                <>
                  <Cover src={issue?.cover_url} title={title} slug={id} className="w-9 shrink-0 !rounded-sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{title}</span>
                    {issue?.number ? <span className="block text-xs text-ink-2">Issue #{issue.number}</span> : null}
                  </span>
                  <time dateTime={date.toISOString()} className="shrink-0 text-xs text-ink-2">{formatter.format(date)}</time>
                </>
              )
              return <li key={id}>{issue_id
                ? <Link to={`/issue/${issue_id}`} className="focusable flex min-h-16 items-center gap-3 px-2 py-2 hover:bg-surface">{content}</Link>
                : <div className="flex min-h-16 items-center gap-3 px-2 py-2">{content}</div>}</li>
            })}
          </ul>
        ) : <Empty title="Nothing marked read yet" body="Mark an issue as read and it will appear here." />}
      {page > 0 || history.data?.more ? (
        <div className="mt-4 flex items-center justify-between gap-2">
          <Button disabled={page === 0 || history.loading} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-xs text-ink-2">Page {page + 1}</span>
          <Button disabled={!history.data?.more || history.loading} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      ) : null}
    </div>
  )
}
