/**
 * Books and editions.
 *
 * Kept out of `db.ts` on purpose: that file is owned by the catalog/recommender
 * session (TASKS.md ownership map), and nothing here needs to live in it.
 *
 * Shape of the world, so the queries below make sense:
 *   - a `book` is the work -- "Thrawn", "Atomic Habits". It is the unit you
 *     track progress against and the unit a playlist references.
 *   - an `edition` is a physical or audio printing of that work, and is where
 *     the ISBN-13 lives. Cover art comes from the ISBN via Open Library, so
 *     the cover belongs to the edition, not the book.
 *   - a book with several editions (hardcover, paperback, audiobook) still has
 *     exactly one reading_progress row per reader, because progress is keyed on
 *     the book. That is invariant 1 in AGENTS.md and it is why playlists
 *     reference books rather than copying them.
 */
import { supabase } from './supabase'

/* The columns a card needs, plus the joins that carry cover art and authors. */
const CARD_SELECT = `
  id, slug, title, subtitle, media, first_published, date_precision,
  description, is_fiction, confidence, series_id, series_position,
  editions ( id, slug, title, format, isbn13, isbn10, cover_url, page_count,
             publication_date, date_precision, audio_seconds,
             publishers ( slug, name ) ),
  book_credits ( role, creators ( slug, name ) ),
  book_genres ( genres ( slug, name ) )
`

export interface BookEdition {
  id: string
  slug: string
  title: string
  format: string
  isbn13: string | null
  isbn10: string | null
  cover_url: string | null
  page_count: number | null
  publication_date: string | null
  date_precision: string
  audio_seconds: number | null
  publisher: { slug: string; name: string } | null
}

export interface BookCard {
  id: string
  slug: string
  title: string
  subtitle: string | null
  media: string
  first_published: string | null
  date_precision: string
  description: string | null
  is_fiction: boolean | null
  confidence: string
  series_id: string | null
  series_position: number | null
  authors: { slug: string; name: string; role: string }[]
  genres: { slug: string; name: string }[]
  editions: BookEdition[]
  /** The edition whose cover we show: earliest printing that has one. */
  cover_url: string | null
  isbn13: string | null
  page_count: number | null
}

type Row = Record<string, unknown>

function shape(r: Row): BookCard {
  const editions: BookEdition[] = ((r.editions as Row[]) ?? []).map((e) => ({
    id: e.id as string,
    slug: e.slug as string,
    title: e.title as string,
    format: e.format as string,
    isbn13: (e.isbn13 as string) ?? null,
    isbn10: (e.isbn10 as string) ?? null,
    cover_url: (e.cover_url as string) ?? null,
    page_count: (e.page_count as number) ?? null,
    publication_date: (e.publication_date as string) ?? null,
    date_precision: (e.date_precision as string) ?? 'unknown',
    audio_seconds: (e.audio_seconds as number) ?? null,
    publisher: (e.publishers as { slug: string; name: string } | null) ?? null,
  }))
  // Print before audio, then earliest publication: the cover a reader expects
  // is the book's own, not the audiobook's alternate art.
  const ranked = [...editions].sort((a, b) => {
    const au = a.format === 'audiobook' ? 1 : 0
    const bu = b.format === 'audiobook' ? 1 : 0
    if (au !== bu) return au - bu
    return (a.publication_date ?? '9999').localeCompare(b.publication_date ?? '9999')
  })
  const withCover = ranked.find((e) => e.cover_url) ?? null

  return {
    id: r.id as string,
    slug: r.slug as string,
    title: r.title as string,
    subtitle: (r.subtitle as string) ?? null,
    media: (r.media as string) ?? 'book',
    first_published: (r.first_published as string) ?? null,
    date_precision: (r.date_precision as string) ?? 'unknown',
    description: (r.description as string) ?? null,
    is_fiction: (r.is_fiction as boolean) ?? null,
    confidence: (r.confidence as string) ?? 'unknown',
    series_id: (r.series_id as string) ?? null,
    series_position: (r.series_position as number) ?? null,
    authors: ((r.book_credits as Row[]) ?? [])
      .map((c) => {
        const cr = c.creators as { slug: string; name: string } | null
        return cr ? { slug: cr.slug, name: cr.name, role: c.role as string } : null
      })
      .filter(Boolean) as { slug: string; name: string; role: string }[],
    genres: ((r.book_genres as Row[]) ?? [])
      .map((g) => g.genres as { slug: string; name: string } | null)
      .filter(Boolean) as { slug: string; name: string }[],
    editions: ranked,
    cover_url: withCover?.cover_url ?? null,
    isbn13: withCover?.isbn13 ?? null,
    page_count: ranked.find((e) => e.page_count)?.page_count ?? null,
  }
}

/**
 * Books for a shelf, by title.
 *
 * Alphabetical rather than "newest first" because `first_published` is null for
 * every book in the seed, deliberately: Open Library's work-level first
 * publication year was wrong for 6 of 49 titles we checked, so it is not
 * stored (see scripts/build_books_seed.py). An alphabetical shelf claims
 * nothing; a shelf ordered by a year we do not actually know would.
 *
 * Server-side ordered and limited -- never "fetch all and slice", which is the
 * rule that keeps an 18,000-row catalog off the phone.
 */
export async function listBooks(limit = 18, offset = 0): Promise<BookCard[]> {
  const { data, error } = await supabase
    .from('books')
    .select(CARD_SELECT)
    .order('title', { ascending: true })
    .range(offset, offset + limit - 1)
  if (error) throw error
  return (data ?? []).map((r) => shape(r as Row))
}

/** One book by slug, or by id -- a playlist row carries the id, not the slug. */
export async function getBook(key: string): Promise<BookCard | null> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)
  const { data, error } = await supabase
    .from('books')
    .select(CARD_SELECT)
    .eq(isUuid ? 'id' : 'slug', key)
    .maybeSingle()
  if (error) throw error
  return data ? shape(data as Row) : null
}

/** Other volumes of the same book series, in reading order. */
export async function getSeriesVolumes(seriesId: string): Promise<BookCard[]> {
  const { data, error } = await supabase
    .from('books')
    .select(CARD_SELECT)
    .eq('series_id', seriesId)
    .order('series_position', { ascending: true, nullsFirst: false })
  if (error) throw error
  return (data ?? []).map((r) => shape(r as Row))
}

/** Where a fact came from. Same citations table the comics side uses. */
export async function getBookCitations(bookId: string) {
  const { data } = await supabase
    .from('citations')
    .select('source_name,url,retrieved_at,note')
    .eq('entity_type', 'book')
    .eq('entity_id', bookId)
  return (data ?? []) as { source_name: string; url: string | null; retrieved_at: string | null; note: string | null }[]
}

/**
 * Append a book to a playlist.
 *
 * `position` is the canonical reading sequence and is shared with issues, so a
 * playlist can legitimately interleave a novel and the comics around it.
 * `group_series_id` stays null: display grouping by comic series means nothing
 * for a book, and the two columns are deliberately separate (invariant 2).
 */
export async function addBookToPlaylist(playlistId: string, bookId: string) {
  const { data: last } = await supabase
    .from('playlist_entries')
    .select('position')
    .eq('playlist_id', playlistId)
    .order('position', { ascending: false })
    .limit(1)
  const base = last?.length ? Number(last[0].position) : 0

  // `playlist_entries_unique_book` is a partial unique index on
  // (playlist_id, book_id), so adding the same book twice is a no-op rather
  // than a duplicate row or an error in the reader's face.
  const { error } = await supabase
    .from('playlist_entries')
    .upsert({
      playlist_id: playlistId,
      position: base + 1,
      kind: 'book',
      book_id: bookId,
      include: 'selected_issues',
    }, { onConflict: 'playlist_id,book_id', ignoreDuplicates: true })
  if (error) throw error
  await supabase
    .from('playlists')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', playlistId)
}

/** True if this book is already an entry in the playlist. */
export async function playlistsWithBook(bookId: string): Promise<Set<string>> {
  const { data } = await supabase
    .from('playlist_entries')
    .select('playlist_id')
    .eq('book_id', bookId)
  return new Set((data ?? []).map((r) => r.playlist_id as string))
}

/* ------------------------- on-demand Open Library ------------------------ */

export interface OpenLibraryCandidate {
  workKey: string
  title: string
  author: string | null
  year: number | null
  editionCount: number
  /** Set when this work is already in the catalog: link, don't import again. */
  slug: string | null
}

/**
 * Candidate books on Open Library for a query.
 *
 * Deliberately unverified: this is a list to choose from, so nothing is
 * claimed and nothing is stored. One request, so search stays interactive.
 * The gates run in `importBook` on the one a reader actually picks -- which
 * is the whole bargain here, the same one the comics side strikes by pulling
 * a series' issues from Metron only when someone opens it.
 */
export async function lookupOpenLibrary(q: string): Promise<OpenLibraryCandidate[]> {
  const { data, error } = await supabase.functions.invoke('fetch-books', { body: { q } })
  if (error) throw error
  if (data?.error) throw new Error(data.error)
  return (data?.results ?? []) as OpenLibraryCandidate[]
}

/**
 * Verify a candidate and store it, returning its slug.
 *
 * Takes a few seconds: the ISBN has to resolve to an edition of this same
 * work and its cover has to actually exist, and Open Library asks anonymous
 * clients for one request a second. A book that fails a check is NOT stored,
 * and the thrown message says which check failed -- a wrong ISBN renders a
 * stranger's book, so refusing is the right answer, not a fallback.
 */
export async function importBook(workKey: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke('fetch-books', { body: { workKey } })
  if (error) {
    // Supabase surfaces a non-2xx as a generic FunctionsHttpError, so the
    // function's own explanation has to be read off the response body.
    const ctx = (error as { context?: Response }).context
    if (ctx?.json) {
      try {
        const body = await ctx.json()
        if (body?.error) throw new Error(body.error)
      } catch (e) {
        if (e instanceof Error && e.message) throw e
      }
    }
    throw error
  }
  if (data?.error) throw new Error(data.error)
  if (!data?.slug) throw new Error('Open Library returned nothing we could store.')
  return data.slug as string
}
