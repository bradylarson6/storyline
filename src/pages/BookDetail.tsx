import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import { useProgress } from '@/hooks/useProgress'
import * as books from '@/lib/books'
import * as db from '@/lib/db'
import { Cover, Button, Tag, Empty, ErrorBox, Sheet, useToast, Unknown } from '@/components/ui'
import { ChevronLeft, PlusIcon, CheckIcon } from '@/components/Icons'
import { fmtDate, fmtYear, confidenceLabel, plural } from '@/lib/format'
import type { Confidence, DatePrecision } from '@/types/db'

/**
 * One book.
 *
 * Progress is a single checkbox, not a page counter: a book is one row in
 * reading_progress keyed (user, book), so marking it read here is immediately
 * true in every playlist and journey that references it. Comics and
 * full-length books are never summed into one completion number (invariant 6),
 * which is why this page shows no percentage next to the comics ones.
 */
export default function BookDetail() {
  const { key = '' } = useParams()
  const { user } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [addOpen, setAddOpen] = useState(false)

  const book = useAsync(() => books.getBook(key), [key])
  const b = book.data

  const volumes = useAsync(
    async () => (b?.series_id ? books.getSeriesVolumes(b.series_id) : []),
    [b?.series_id],
  )
  const cites = useAsync(async () => (b ? books.getBookCitations(b.id) : []), [b?.id])
  const playlists = useAsync(async () => (user ? db.listPlaylists() : []), [user?.id])

  const bookIds = useMemo(() => (b ? [b.id] : []), [b?.id])
  const prog = useProgress(user?.id ?? null, [], bookIds)
  const done = b ? prog.isDone(b.id) : false

  if (book.loading) {
    return (
      <div className="px-4 py-6 lg:px-8">
        <div className="skeleton h-7 w-40 rounded" />
        <div className="skeleton mt-4 h-64 w-44 rounded-xl" />
        <div className="skeleton mt-4 h-4 w-2/3 rounded" />
      </div>
    )
  }
  if (book.error) return <ErrorBox error={book.error} retry={book.reload} />
  if (!b) return <Empty title="Book not found" body={`No book with the slug “${key}”.`} />

  const authors = b.authors.filter((a) => a.role === 'author')
  const others = b.authors.filter((a) => a.role !== 'author')
  const print = b.editions.filter((e) => e.format !== 'audiobook')
  const audio = b.editions.filter((e) => e.format === 'audiobook')

  async function toggleRead() {
    if (!user) { nav('/signin'); return }
    try {
      await prog.toggle(b!.id, 'book')
      toast.push(done ? 'Marked unread' : `Marked “${b!.title}” read`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not save', 'err')
    }
  }

  async function addToPlaylist(playlistId: string, name: string) {
    try {
      await books.addBookToPlaylist(playlistId, b!.id)
      setAddOpen(false)
      toast.push(`Added to “${name}”`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not add', 'err')
    }
  }

  return (
    <div className="animate-rise pb-10">
      <div className="px-4 pt-4 md:px-6 lg:px-8">
        <button
          type="button" onClick={() => nav(-1)}
          className="focusable -ml-1 inline-flex items-center gap-1 rounded-lg py-1 pl-1 pr-2 text-[13px] text-ink-3 hover:text-ink"
        >
          <ChevronLeft className="h-4 w-4" /> Back
        </button>
      </div>

      <section className="grid gap-5 px-4 pt-3 md:px-6 lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-8 lg:px-8">
        <div className="mx-auto w-[150px] shrink-0 sm:w-[170px] lg:mx-0 lg:w-full">
          <Cover src={b.cover_url} title={b.title} slug={b.slug} eager />
        </div>

        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-widest text-accent">
            {b.media === 'graphic_novel' ? 'Graphic novel' : 'Book'}
          </p>
          <h1 className="mt-1.5 text-[23px] font-extrabold leading-tight tracking-tight sm:text-[30px]">
            {b.title}
          </h1>
          {b.subtitle ? (
            <p className="mt-1 text-[15px] leading-snug text-ink-2">{b.subtitle}</p>
          ) : null}

          <p className="mt-2 text-[13.5px] text-ink-2">
            {authors.length ? authors.map((a) => a.name).join(', ') : <Unknown>Author unknown</Unknown>}
            {b.first_published ? (
              <span className="text-ink-3"> · {fmtYear(b.first_published)}</span>
            ) : null}
            {b.page_count ? (
              <span className="text-ink-3"> · {plural(b.page_count, 'page')}</span>
            ) : null}
          </p>

          {volumes.data && volumes.data.length > 1 && b.series_position ? (
            <p className="mt-1 text-[12.5px] text-ink-3">
              Book {b.series_position} of {volumes.data.length} in this series
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant={done ? 'ghost' : 'primary'} onClick={toggleRead}>
              {done ? (
                <span className="inline-flex items-center gap-1.5">
                  <CheckIcon className="h-4 w-4" /> Read
                </span>
              ) : 'Mark as read'}
            </Button>
            <Button
              onClick={() => (user ? setAddOpen(true) : nav('/signin'))}
            >
              <span className="inline-flex items-center gap-1.5">
                <PlusIcon className="h-4 w-4" /> Add to playlist
              </span>
            </Button>
          </div>

          {b.description ? (
            <p className="mt-5 max-w-2xl text-[14px] leading-relaxed text-ink-2">{b.description}</p>
          ) : null}

          {b.genres.length ? (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {b.genres.map((g) => <Tag key={g.slug}>{g.name}</Tag>)}
              {others.map((c) => <Tag key={c.slug}>{c.name} · {c.role}</Tag>)}
            </div>
          ) : null}
        </div>
      </section>

      {/* ------------------------------ editions ------------------------------ */}
      <section className="mt-9 px-4 md:px-6 lg:px-8">
        <h2 className="text-[15px] font-bold">Editions</h2>
        <p className="mt-1 text-[12.5px] text-ink-3">
          One reading position is kept for the book, whichever edition you read.
        </p>
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-elev">
          {[...print, ...audio].map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3.5 py-3">
              <span className="text-[13.5px] font-semibold capitalize">
                {e.format.replace(/_/g, ' ')}
              </span>
              <span className="text-[12.5px] text-ink-3">
                {e.publisher?.name ?? <Unknown>Publisher unknown</Unknown>}
              </span>
              <span className="text-[12.5px] text-ink-3">
                {e.publication_date
                  ? fmtDate(e.publication_date, e.date_precision as DatePrecision)
                  : <Unknown>Date unknown</Unknown>}
              </span>
              {e.page_count ? (
                <span className="text-[12.5px] text-ink-3">{plural(e.page_count, 'page')}</span>
              ) : null}
              <span className="ml-auto font-mono text-[11.5px] text-ink-3">
                {e.isbn13 ?? '—'}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* ------------------------------ the series ---------------------------- */}
      {volumes.data && volumes.data.length > 1 ? (
        <section className="mt-9 px-4 md:px-6 lg:px-8">
          <h2 className="text-[15px] font-bold">In this series</h2>
          <div className="mt-3 flex gap-3 overflow-x-auto pb-2">
            {volumes.data.map((v) => (
              <Link
                key={v.id} to={`/book/${v.slug}`}
                className={`focusable block w-[108px] shrink-0 ${v.id === b.id ? '' : 'opacity-85 hover:opacity-100'}`}
              >
                <Cover src={v.cover_url} title={v.title} slug={v.slug} />
                <p className="mt-1.5 line-clamp-2 text-[12.5px] font-semibold leading-tight">{v.title}</p>
                {v.series_position ? (
                  <p className="text-[11px] text-ink-3">Book {v.series_position}</p>
                ) : null}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* -------------------------------- sources ----------------------------- */}
      <section className="mt-9 px-4 md:px-6 lg:px-8">
        <h2 className="text-[15px] font-bold">Sources</h2>
        <p className="mt-1 text-[12.5px] text-ink-3">
          Metadata confidence: {confidenceLabel[b.confidence as Confidence] ?? b.confidence}.
          Cover art and ISBNs come from Open Library.
        </p>
        {cites.data?.length ? (
          <ul className="mt-2 space-y-1">
            {cites.data.map((c, i) => (
              <li key={i} className="text-[12.5px] text-ink-3">
                {c.url ? (
                  <a href={c.url} target="_blank" rel="noreferrer" className="focusable text-ink-2 underline underline-offset-2 hover:text-ink">
                    {c.source_name}
                  </a>
                ) : c.source_name}
                {c.retrieved_at ? ` · retrieved ${c.retrieved_at}` : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <Sheet open={addOpen} onClose={() => setAddOpen(false)} title="Add to playlist">
        {playlists.data?.length ? (
          <div className="space-y-1">
            {playlists.data.map((p) => (
              <button
                key={p.id} type="button" onClick={() => addToPlaylist(p.id, p.name)}
                className="focusable flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-[14px] hover:bg-white/[0.06]"
              >
                <span className="truncate">{p.name}</span>
                <PlusIcon className="h-4 w-4 shrink-0 text-ink-3" />
              </button>
            ))}
          </div>
        ) : (
          <Empty
            title="No playlists yet"
            body="Create one in your Library, then add this book to it."
            action={<Button onClick={() => nav('/library')}>Go to Library</Button>}
          />
        )}
      </Sheet>
    </div>
  )
}
