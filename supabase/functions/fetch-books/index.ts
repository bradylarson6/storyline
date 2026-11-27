import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

/**
 * Look a book up on Open Library and, on request, store it.
 *
 * The comics catalog is pre-harvested because Metron needs credentials and a
 * 20/minute budget; books are the opposite. Open Library needs no key, so
 * there is no reason to pre-load thousands of titles nobody asked for. A book
 * enters the catalog when somebody searches for it, which is the same bargain
 * `fetch-series-issues` strikes for comic issues.
 *
 * Two request shapes, split so the interactive one stays fast:
 *
 *   { q }                 search Open Library. ONE request, no writes, no
 *                         verification -- these are candidates to choose from,
 *                         so nothing is claimed and nothing is stored.
 *   { workKey, ... }      verify that one work and store it. Three or four
 *                         requests, spaced for Open Library's 1/second
 *                         anonymous limit, so expect ~4 seconds.
 *
 * THE GATES. A wrong ISBN renders a different book's cover, which
 * data/catalog/SCHEMA.md calls the worst failure mode we have. A book is
 * stored only if all of these hold, each checked over HTTP rather than
 * assumed. They are the same gates `scripts/build_books_seed.py` applies to
 * the seeded catalog, so an on-demand book is no less trustworthy than a
 * curated one:
 *
 *   1. the edition's ISBN-13 has a valid check digit AND sits in the English
 *      registration group (978-0 / 978-1). That is a property of the number
 *      itself, not a guess, and it is what keeps a Turkish printing of
 *      Neuromancer or a German schools edition of The Hobbit out -- both of
 *      which Open Library records as English;
 *   2. openlibrary.org/isbn/<isbn>.json resolves, AND resolves to an edition
 *      of the SAME WORK. Resolving to something is not enough: Open Library
 *      holds duplicate edition records, and same-work is the check that rules
 *      out an ISBN belonging to somebody else's book;
 *   3. covers.openlibrary.org returns a real image for that ISBN, fetched with
 *      default=false so a missing cover 404s instead of returning a blank 1x1
 *      GIF with HTTP 200.
 *
 * WHAT IS DELIBERATELY NOT STORED. An on-demand book carries no description
 * and no genres. Seeded books have a spoiler-free premise because a person
 * wrote one; Open Library's descriptions are contributor-written, frequently
 * lifted from publisher copy, and not ours to reproduce. Subjects are too
 * noisy to map onto our genre list without inventing the mapping. Both render
 * as unknown, which is correct. No first-publication year is stored either,
 * for the reason recorded in ROADMAP.md: the provider's work-level year was
 * wrong for at least 6 of the 49 seeded titles.
 *
 * Writes use the service role; nothing here needs a credential from the
 * caller, because Open Library is anonymous.
 */

const OL = "https://openlibrary.org"
const COVERS = "https://covers.openlibrary.org/b/isbn"
const UA = "Storyline/0.1 (reading-list app; contact via repository owner)"

// Open Library asks anonymous clients for no more than one request a second.
const SPACING_MS = 1_100

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  })

function serviceClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  )
}

let lastCall = 0
async function throttle() {
  const gap = Date.now() - lastCall
  if (gap < SPACING_MS) await new Promise((r) => setTimeout(r, SPACING_MS - gap))
  lastCall = Date.now()
}

async function olGet(url: string): Promise<Record<string, unknown> | null> {
  await throttle()
  const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": UA } })
  if (r.status === 404) return null
  if (!r.ok) throw Object.assign(new Error(`Open Library responded ${r.status}`), { status: r.status })
  return await r.json()
}

/* ------------------------------ normalisation ----------------------------- */

function fold(s: string): string {
  return (s ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function slugify(s: string): string {
  return (s ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, "-")
}

/** Valid ISBN-13 check digit, or null. */
function isbn13(raw: unknown): string | null {
  const d = String(raw ?? "").replace(/[^0-9]/g, "")
  if (d.length !== 13) return null
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10 === Number(d[12]) ? d : null
}

/** 978-0 and 978-1 are the English-language ISBN registration group. */
const englishGroup = (i: string) => i.startsWith("9780") || i.startsWith("9781")

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7,
  august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9,
  oct: 10, nov: 11, dec: 12,
}

/**
 * Open Library's publish_date is free text. Never interpolates: a month-only
 * date becomes the 1st with precision 'month', a year-only date 1 January
 * with precision 'year', and anything unparseable is null/'unknown'.
 */
function parseDate(raw: unknown): { date: string | null; precision: string } {
  const s = String(raw ?? "").trim()
  if (!s) return { date: null, precision: "unknown" }
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return { date: s, precision: "day" }
  m = s.match(/^(\d{4})-(\d{2})$/)
  if (m) return { date: `${m[1]}-${m[2]}-01`, precision: "month" }
  const words = s.match(/[A-Za-z]+|\d+/g) ?? []
  let month: number | null = null
  let year: number | null = null
  let day: number | null = null
  for (const w of words) {
    const lower = w.toLowerCase()
    if (month === null && lower in MONTHS) month = MONTHS[lower]
    else if (year === null && /^\d{4}$/.test(w)) year = Number(w)
    else if (day === null && /^\d{1,2}$/.test(w)) day = Number(w)
  }
  if (year && month && day && day >= 1 && day <= 31) {
    return { date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`, precision: "day" }
  }
  if (year && month) return { date: `${year}-${String(month).padStart(2, "0")}-01`, precision: "month" }
  if (year) return { date: `${year}-01-01`, precision: "year" }
  return { date: null, precision: "unknown" }
}

/* MARC country codes for English-language markets. Used only as a fallback
 * when an edition records no language at all, and never to claim a language:
 * such an edition is stored with language null. */
const ANGLOPHONE = new Set([
  "nyu", "cau", "mau", "nju", "ilu", "txu", "pau", "mnu", "ohu", "miu", "wau",
  "ctu", "inu", "vau", "cou", "gau", "flu", "nbu", "scu", "oru", "mdu", "dcu",
  "tnu", "ksu", "mou", "azu", "nvu", "utu", "wiu", "iau", "nhu", "riu", "vtu",
  "meu", "aku", "hiu", "deu", "ncu", "alu", "aru", "lau", "oku", "wvu", "idu",
  "mtu", "ndu", "sdu", "wyu", "nmu", "msu", "kyu", "xxu", "enk", "stk", "wlk",
  "nik", "xxk", "ie", "onc", "bcc", "quc", "aac", "mac", "at", "nsw", "vra",
  "qea", "sa", "wea", "tma",
])

const PRINT_FORMATS = new Set([
  "hardcover", "paperback", "mass market paperback", "trade paperback",
  "library binding", "", "softcover", "paperback / softback",
])
const AUDIO_HINTS = ["audio", "cd", "cassette", "mp3"]

type Ed = Record<string, unknown>

const isEnglish = (e: Ed) =>
  ((e.languages as { key?: string }[]) ?? []).some((l) => l?.key === "/languages/eng")
const isAnglophone = (e: Ed) => ANGLOPHONE.has(String(e.publish_country ?? "").trim())
const isAudio = (e: Ed) => {
  const fmt = String(e.physical_format ?? "").toLowerCase()
  const pub = ((e.publishers as string[]) ?? []).join(" ").toLowerCase()
  return AUDIO_HINTS.some((h) => fmt.includes(h)) || pub.includes("audio")
}

/** Rank editions; -1 means "not eligible at all". Mirrors the seed builder. */
function score(e: Ed, audio: boolean): number {
  const i = ((e.isbn_13 as string[]) ?? []).map(isbn13).find((x) => x && englishGroup(x))
  if (!i || !e.covers) return -1
  if (audio !== isAudio(e)) return -1
  const fmt = String(e.physical_format ?? "").toLowerCase()
  if (!audio && fmt && !PRINT_FORMATS.has(fmt)) return -1
  if (!isEnglish(e) && !isAnglophone(e)) return -1
  let s = 0
  s += isEnglish(e) ? 40 : 0
  s += isAnglophone(e) ? 15 : 0
  s += (e.publishers as string[])?.length ? 12 : 0
  s += e.number_of_pages ? 10 : 0
  s += e.publish_date ? 8 : 0
  s += ["hardcover", "paperback", "trade paperback"].includes(fmt) ? 6 : 0
  return s
}

function bestEdition(entries: Ed[], audio: boolean): Ed | null {
  let best: Ed | null = null
  let bestScore = 0
  for (const e of entries) {
    const s = score(e, audio)
    if (s > bestScore) { best = e; bestScore = s }
  }
  return best
}

const pickIsbn = (e: Ed) =>
  ((e.isbn_13 as string[]) ?? []).map(isbn13).find((x) => x && englishGroup(x)) ?? null

/** Gate 2: the ISBN must resolve to an edition of this very work. */
async function isbnResolvesToWork(isbn: string, workKey: string): Promise<boolean> {
  const doc = await olGet(`${OL}/isbn/${isbn}.json`)
  if (!doc) return false
  return ((doc.works as { key?: string }[]) ?? []).some((w) => w?.key === workKey)
}

/** Gate 3: a real cover image, not a blank placeholder. */
async function coverExists(isbn: string): Promise<boolean> {
  await throttle()
  try {
    const r = await fetch(`${COVERS}/${isbn}-L.jpg?default=false`, { headers: { "User-Agent": UA } })
    if (!r.ok) return false
    const buf = await r.arrayBuffer()
    return buf.byteLength > 2000
  } catch {
    return false
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })

  let body: Record<string, unknown> = {}
  try { body = await req.json() } catch { /* fall through to the 400 below */ }

  const db = serviceClient()

  /* ---------------------------------------------------------------- search */
  // One request, no writes. These are candidates for a person to choose from,
  // so nothing here is verified and nothing is claimed.
  if (typeof body.q === "string" && body.q.trim()) {
    const q = body.q.trim()
    try {
      const url = `${OL}/search.json?${new URLSearchParams({
        q,
        fields: "key,title,author_name,first_publish_year,edition_count,cover_i",
        limit: "10",
      })}`
      const res = await olGet(url)
      const docs = ((res?.docs as Record<string, unknown>[]) ?? [])
        .filter((d) => d.key && d.title && (d.edition_count as number ?? 0) > 0)
        .slice(0, 8)
        .map((d) => ({
          workKey: d.key as string,
          title: d.title as string,
          author: ((d.author_name as string[]) ?? [])[0] ?? null,
          year: (d.first_publish_year as number) ?? null,
          editionCount: (d.edition_count as number) ?? 0,
        }))

      // Mark the ones already in the catalog so the UI can link rather than
      // offer to import them again.
      const keys = docs.map((d) => d.workKey)
      const known = new Map<string, string>()
      if (keys.length) {
        const { data } = await db
          .from("external_ids")
          .select("external_id, entity_id, metadata_sources!inner(slug)")
          .eq("entity_type", "book")
          .eq("metadata_sources.slug", "openlibrary")
          .in("external_id", keys)
        const ids = (data ?? []).map((r) => r.entity_id as string)
        if (ids.length) {
          const { data: books } = await db.from("books").select("id,slug").in("id", ids)
          const slugById = new Map((books ?? []).map((b) => [b.id as string, b.slug as string]))
          for (const r of data ?? []) {
            const slug = slugById.get(r.entity_id as string)
            if (slug) known.set(r.external_id as string, slug)
          }
        }
      }

      return json({
        status: "ok",
        results: docs.map((d) => ({ ...d, slug: known.get(d.workKey) ?? null })),
      })
    } catch (e) {
      return json({ error: (e as Error).message }, 502)
    }
  }

  /* ---------------------------------------------------------------- import */
  if (typeof body.workKey === "string" && body.workKey.startsWith("/works/")) {
    const workKey = body.workKey
    try {
      // Already imported? Identity is the Open Library work key, not the
      // title: two books can share a title, and a slug cannot be trusted to
      // mean the same work.
      const { data: existing } = await db
        .from("external_ids")
        .select("entity_id, metadata_sources!inner(slug)")
        .eq("entity_type", "book")
        .eq("metadata_sources.slug", "openlibrary")
        .eq("external_id", workKey)
        .maybeSingle()
      if (existing?.entity_id) {
        const { data: b } = await db
          .from("books").select("slug").eq("id", existing.entity_id).maybeSingle()
        if (b?.slug) return json({ status: "cached", slug: b.slug })
      }

      const work = await olGet(`${OL}${workKey}.json`)
      if (!work) return json({ error: "That work is not on Open Library." }, 404)

      const edRes = await olGet(`${OL}${workKey}/editions.json?limit=200`)
      const entries = (edRes?.entries as Ed[]) ?? []
      const printEd = bestEdition(entries, false)
      if (!printEd) {
        return json({
          error: "No edition of this book passes our checks: it needs an English-group "
               + "ISBN-13 with real cover art on Open Library.",
          code: "no_eligible_edition",
        }, 422)
      }

      const isbn = pickIsbn(printEd)!
      if (!await isbnResolvesToWork(isbn, workKey)) {
        return json({
          error: `ISBN ${isbn} does not resolve to an edition of this work, so it is not safe to store.`,
          code: "isbn_mismatch",
        }, 422)
      }
      if (!await coverExists(isbn)) {
        return json({
          error: `Open Library has no cover image for ISBN ${isbn}.`,
          code: "no_cover",
        }, 422)
      }

      const audioEd = bestEdition(entries, true)
      let audioIsbn = audioEd ? pickIsbn(audioEd) : null
      if (audioIsbn && !(await isbnResolvesToWork(audioIsbn, workKey))) audioIsbn = null
      if (audioIsbn && !(await coverExists(audioIsbn))) audioIsbn = null

      const { data: src } = await db
        .from("metadata_sources").select("id").eq("slug", "openlibrary").single()

      /* ----- author. Open Library stores some surname-first; flipping on the
       * comma rearranges the provider's own string rather than inventing one,
       * and the original is kept as the sort name. ----- */
      let authorSlug: string | null = null
      const authorKey = ((work.authors as { author?: { key?: string } }[]) ?? [])[0]?.author?.key
      let authorName: string | null = typeof body.author === "string" ? body.author : null
      if (authorKey) {
        const a = await olGet(`${OL}${authorKey}.json`)
        if (a?.name) authorName = String(a.name)
      }
      if (authorName) {
        let display = authorName
        let sort: string | null = null
        if ((authorName.match(/,/g) ?? []).length === 1) {
          const [last, first] = authorName.split(",").map((x) => x.trim())
          display = `${first} ${last}`.trim()
          sort = authorName
        }
        authorSlug = slugify(display)
        await db.from("creators")
          .upsert({ slug: authorSlug, name: display, sort_name: sort }, { onConflict: "slug" })
      }

      /* ----- the book itself. The title is Open Library's, verbatim: we have
       * no curated title for a book nobody wrote one for, and rewriting a
       * provider's value is how you end up asserting something nobody said.
       * description and first_published stay null on purpose (see the header). */
      const title = String(work.title ?? body.title ?? "").trim()
      if (!title) return json({ error: "That work has no title on Open Library." }, 422)

      let slug = slugify(title)
      const { data: clash } = await db
        .from("books").select("id,slug").eq("slug", slug).maybeSingle()
      if (clash) slug = `${slug}-${isbn.slice(-5)}`

      const { data: book, error: bErr } = await db
        .from("books")
        .upsert({
          slug,
          title,
          subtitle: work.subtitle ? String(work.subtitle) : null,
          media: "book",
          first_published: null,
          date_precision: "unknown",
          description: null,
          language: "en",
          confidence: "verified",
        }, { onConflict: "slug" })
        .select("id,slug")
        .single()
      if (bErr) throw bErr

      if (authorSlug) {
        const { data: cr } = await db
          .from("creators").select("id").eq("slug", authorSlug).single()
        if (cr) {
          await db.from("book_credits").upsert(
            { book_id: book.id, creator_id: cr.id, role: "author" },
            { onConflict: "book_id,creator_id,role", ignoreDuplicates: true },
          )
        }
      }

      /* ----- editions ----- */
      const rows: Record<string, unknown>[] = []
      const build = (e: Ed, i: string, format: string) => {
        const { date, precision } = parseDate(e.publish_date)
        return {
          slug: `${slug}-${format}`,
          title: e.title ? String(e.title) : title,
          format,
          book_id: book.id,
          isbn13: i,
          isbn10: ((e.isbn_10 as string[]) ?? [])[0] ?? null,
          publication_date: date,
          date_precision: precision,
          // A page count is a property of a printing, and an audiobook has
          // none. Open Library carries no runtimes, so audio_seconds is null
          // rather than estimated.
          page_count: format === "audiobook" ? null : (e.number_of_pages as number) ?? null,
          audio_seconds: null,
          language: isEnglish(e) ? "en" : null,
          cover_url: `${COVERS}/${i}-L.jpg`,
          cover_source_id: src?.id ?? null,
          confidence: "verified",
        }
      }

      const fmt = String(printEd.physical_format ?? "").toLowerCase()
      rows.push(build(
        printEd, isbn,
        fmt.includes("hardcover") || fmt.includes("library binding") ? "hardcover" : "paperback",
      ))
      if (audioEd && audioIsbn) rows.push(build(audioEd, audioIsbn, "audiobook"))

      // publishers, as Open Library spells them
      for (const [idx, e] of [printEd, audioEd].entries()) {
        if (!e) continue
        const name = ((e.publishers as string[]) ?? [])[0]
        if (!name) continue
        const pslug = slugify(name)
        await db.from("publishers")
          .upsert({ slug: pslug, name }, { onConflict: "slug", ignoreDuplicates: true })
        const { data: p } = await db
          .from("publishers").select("id").eq("slug", pslug).maybeSingle()
        if (p && rows[idx]) rows[idx].publisher_id = p.id
      }

      const { error: eErr } = await db
        .from("editions").upsert(rows, { onConflict: "slug" })
      if (eErr) throw eErr

      /* ----- provenance: where this came from, and what it was called there */
      if (src?.id) {
        await db.from("external_ids").upsert({
          entity_type: "book", entity_id: book.id, source_id: src.id,
          external_id: workKey, url: `${OL}${workKey}`,
        }, { onConflict: "source_id,entity_type,external_id", ignoreDuplicates: true })

        const today = new Date().toISOString().slice(0, 10)
        await db.from("citations").insert({
          entity_type: "book", entity_id: book.id, source_name: "Open Library",
          url: `${OL}${workKey}`, retrieved_at: today,
          note: "Imported on demand from a search; ISBN verified to resolve to this work "
              + "and its cover verified to exist.",
        })
      }

      // The book search document folds in author names through a trigger that
      // reads book_credits, which did not exist when the row was inserted.
      // Writing the title back re-fires it, so the author is searchable.
      await db.from("books").update({ title }).eq("id", book.id)

      return json({
        status: "imported",
        slug: book.slug,
        title,
        editions: rows.length,
        isbn,
      })
    } catch (e) {
      const status = (e as { status?: number }).status ?? 500
      return json({ error: (e as Error).message }, status === 429 ? 429 : 502)
    }
  }

  return json({ error: "Send { q } to search, or { workKey } to import." }, 400)
})
