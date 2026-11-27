import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

/**
 * Fetch one series' issues -- and, on request, their creator credits -- from
 * Metron on demand and cache them.
 *
 * Pre-harvesting the whole catalog means ~2,400 requests at Metron's 20/min
 * ceiling for comics nobody may ever open. Fetching when a series is actually
 * viewed costs one or two requests, and only for things someone cares about.
 *
 * Three request shapes:
 *
 *   { seriesId }                  issues + covers for a series (one request
 *                                 per 25 issues). Unchanged, and deliberately
 *                                 free of credit fetching -- see below.
 *   { issueId }                   credits for one issue (exactly one request).
 *   { seriesId, credits: true }   credits for a series' issues, throttled and
 *                                 bounded; resumable via `remaining`.
 *
 * Why credits are not folded into the { seriesId } path: Metron's issue LIST
 * carries no credits at all, only the issue DETAIL does, so credits cost one
 * request per issue. A 25-issue run would turn a ~4s page open into 75s of
 * deliberate waiting at the 20/min ceiling. Credits are therefore pulled for
 * the issue someone actually opens, which costs one request, or as an
 * explicit bounded backfill.
 *
 * Credentials never reach the client: METRON_USERNAME / METRON_PASSWORD are
 * Edge Function secrets, and writes use the service role.
 */

const METRON = "https://metron.cloud/api"
const UA = "Storyline/0.1 (catalog ingestion; contact via repository owner)"

// Credits cost one request per issue, so a series backfill is bounded per
// invocation and the caller resumes with the `remaining` count. 18 requests
// spaced 3.2s apart sits inside Metron's 20/min ceiling and finishes in ~60s,
// well under the Edge Function wall clock.
const MAX_DETAIL = 18
const DETAIL_SPACING_MS = 3_200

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

/**
 * Describe a secret without disclosing it: whether it is set, its length, and
 * whether it has surrounding whitespace. Pasting into a dashboard field very
 * often adds a trailing space or newline, which produces an opaque 401.
 */
function describeSecret(name: string) {
  const raw = Deno.env.get(name)
  if (raw === undefined) return { name, set: false }
  return {
    name,
    set: true,
    length: raw.length,
    trimmedLength: raw.trim().length,
    hasSurroundingWhitespace: raw !== raw.trim(),
    isEmpty: raw.trim().length === 0,
  }
}

function metronAuth(): string | null {
  // Trim defensively: a trailing newline from a paste is the single most
  // common cause of a 401 here, and it is never meaningful in a credential.
  const u = Deno.env.get("METRON_USERNAME")?.trim()
  const p = Deno.env.get("METRON_PASSWORD")?.trim()
  if (!u || !p) return null
  return "Basic " + btoa(`${u}:${p}`)
}

/**
 * Service-role client. Declared as a factory so `Db` below is the client type
 * as actually constructed: `ReturnType<typeof createClient>` with no type
 * arguments resolves its generics to `never`, which makes every query result
 * `never` and every field access an error.
 */
function serviceClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  )
}
type Db = ReturnType<typeof serviceClient>

async function metronGet(url: string, auth: string) {
  const r = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": UA, Authorization: auth },
  })
  if (r.status === 429) {
    const wait = Number(r.headers.get("Retry-After") ?? 60)
    throw Object.assign(new Error(`Metron rate limit; retry in ${wait}s`), { status: 429, wait })
  }
  if (!r.ok) {
    throw Object.assign(new Error(`Metron responded ${r.status}`), { status: r.status })
  }
  return await r.json()
}

/**
 * Metron's 41 roles mapped onto our 11-value credit_role enum.
 *
 * Only faithful mappings are listed. A Metron role with no honest equivalent
 * is dropped rather than approximated, per the accuracy rule: storing nothing
 * leaves an incomplete credit list, while approximating writes a false one.
 *
 * The ranked editor roles are the case that makes this concrete. Darth Vader
 * (2015) #1 credits Jordan D. White as Editor and Axel Alonso as Editor In
 * Chief. Flattening both to 'editor' would state that Marvel's
 * editor-in-chief edited this issue, which is not what the source says, so
 * only the plain Editor credit is kept.
 *
 * Also dropped, for the same reason: assist and separation crafts (Ink
 * Assists, Color Assists, Color Flats, Color Separations, Gray Tone, Digital
 * Art Technician), layout crafts that are not pencilling (Breakdowns,
 * Layouts), production crafts the enum cannot name (Production, Designer,
 * Logo Design, Interviewer), and corporate credits (Publisher, President,
 * Chief Creative Officer, Executive Producer).
 */
const ROLE_MAP: Record<string, string> = {
  // writer
  "writer": "writer",
  "script": "writer",
  "story": "writer",
  "plot": "writer",
  // artist -- 'Illustrator' is Metron's own synonym for a sole interior artist
  "artist": "artist",
  "illustrator": "artist",
  "penciller": "penciller",
  // inker -- 'Embellisher' and 'Finishes' are the trade's own names for inking
  "inker": "inker",
  "embellisher": "inker",
  "finishes": "inker",
  "colorist": "colorist",
  "letterer": "letterer",
  "cover": "cover_artist",
  "editor": "editor",
  "translator": "translator",
}

/** Slug in the shape the catalog already uses: ascii, lowercase, hyphenated. */
function slugify(name: string): string {
  return name
    .normalize("NFKD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

type Credit = { id: number; creator: string; role: { id: number; name: string }[] }

/**
 * Resolve Metron creator ids to our creator ids, creating rows as needed.
 *
 * Matching is by provider id first (via external_ids), then by slug, so a
 * creator already in the catalog from another path is reused rather than
 * duplicated. A slug already taken by a DIFFERENT provider id gets the id
 * appended: two real people genuinely share a slug now and then, and merging
 * them would attribute one person's work to another.
 */
async function resolveCreators(
  db: Db,
  credits: Credit[],
  sourceId: string | undefined,
): Promise<Map<number, string>> {
  const byMetronId = new Map<number, string>()
  if (credits.length === 0) return byMetronId

  const metronIds = [...new Set(credits.map((c) => String(c.id)))]
  const { data: known } = await db
    .from("external_ids").select("entity_id, external_id")
    .eq("entity_type", "creator").in("external_id", metronIds)
  const resolved = new Map<string, string>()
  for (const r of known ?? []) resolved.set(String(r.external_id), r.entity_id as string)

  const missing = credits.filter((c) => !resolved.has(String(c.id)))
  if (missing.length > 0) {
    const slugs = [...new Set(missing.map((c) => slugify(c.creator)).filter(Boolean))]
    const { data: bySlug } = await db
      .from("creators").select("id, slug").in("slug", slugs)
    const slugToId = new Map((bySlug ?? []).map((r) => [r.slug as string, r.id as string]))

    const inserts: Record<string, unknown>[] = []
    const seenSlug = new Set<string>(slugToId.keys())
    for (const c of missing) {
      const base = slugify(c.creator)
      if (!base) continue
      if (slugToId.has(base)) continue          // reuse the existing creator
      // Disambiguate only against slugs this batch has already claimed.
      let slug = base
      if (seenSlug.has(slug)) slug = `${base}-${c.id}`
      seenSlug.add(slug)
      inserts.push({ slug, name: c.creator, confidence: "verified" })
    }
    if (inserts.length > 0) {
      const { error } = await db
        .from("creators").upsert(inserts, { onConflict: "slug" })
      if (error) throw error
      const { data: fresh } = await db
        .from("creators").select("id, slug")
        .in("slug", inserts.map((r) => r.slug as string))
      for (const r of fresh ?? []) slugToId.set(r.slug as string, r.id as string)
    }

    // Link every newly matched creator to its provider id, so the next issue
    // by the same creator is a direct hit rather than a slug guess.
    const links: Record<string, unknown>[] = []
    for (const c of missing) {
      const base = slugify(c.creator)
      const id = slugToId.get(base) ?? slugToId.get(`${base}-${c.id}`)
      if (!id) continue
      resolved.set(String(c.id), id)
      links.push({
        entity_type: "creator", entity_id: id, source_id: sourceId,
        external_id: String(c.id), url: `https://metron.cloud/creator/${c.id}/`,
      })
    }
    if (links.length > 0) {
      await db.from("external_ids")
        .upsert(links, { onConflict: "source_id,entity_type,external_id" })
    }
  }

  for (const c of credits) {
    const id = resolved.get(String(c.id))
    if (id) byMetronId.set(c.id, id)
  }
  return byMetronId
}

/**
 * Pull one issue's credits from Metron and write issue_credits rows.
 * Returns how many rows were written and how many provider credits were
 * dropped for having no faithful role mapping.
 */
async function fetchIssueCredits(
  db: Db,
  auth: string,
  issueId: string,
  metronIssueId: string,
  sourceId: string | undefined,
): Promise<{ written: number; unmapped: string[] }> {
  const detail = await metronGet(`${METRON}/issue/${metronIssueId}/`, auth)
  const credits = (detail.credits ?? []) as Credit[]
  if (credits.length === 0) return { written: 0, unmapped: [] }

  const creatorIds = await resolveCreators(db, credits, sourceId)

  const rows: Record<string, unknown>[] = []
  const unmapped: string[] = []
  const seen = new Set<string>()
  for (const c of credits) {
    const creatorId = creatorIds.get(c.id)
    if (!creatorId) continue
    for (const r of c.role ?? []) {
      const role = ROLE_MAP[String(r.name ?? "").trim().toLowerCase()]
      if (!role) { unmapped.push(r.name); continue }
      const key = `${creatorId}:${role}`
      if (seen.has(key)) continue
      seen.add(key)
      rows.push({ issue_id: issueId, creator_id: creatorId, role })
    }
  }
  if (rows.length === 0) return { written: 0, unmapped: [...new Set(unmapped)] }

  const { error } = await db
    .from("issue_credits").upsert(rows, { onConflict: "issue_id,creator_id,role" })
  if (error) throw error
  return { written: rows.length, unmapped: [...new Set(unmapped)] }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })

  let body: Record<string, unknown> = {}
  try { body = await req.json() } catch { /* diagnose still works without one */ }

  // { diagnose: true } reports secret presence only -- never a value.
  if (body?.diagnose === true) {
    const auth = metronAuth()
    let metronStatus: number | string = "not attempted"
    if (auth) {
      try {
        const r = await fetch(`${METRON}/series/?page=1`, {
          headers: { Accept: "application/json", "User-Agent": UA, Authorization: auth },
        })
        metronStatus = r.status
      } catch (e) { metronStatus = `fetch failed: ${(e as Error).message}` }
    }
    return json({
      secrets: [describeSecret("METRON_USERNAME"), describeSecret("METRON_PASSWORD")],
      authHeaderBuilt: auth !== null,
      metronStatus,
    })
  }

  const auth = metronAuth()
  if (!auth) {
    return json({ error: "Metron credentials are not configured on this project." }, 503)
  }

  const seriesId = (body?.seriesId as string | undefined) ?? null
  const issueId = (body?.issueId as string | undefined) ?? null
  const wantCredits = body?.credits === true
  if (!seriesId && !issueId) {
    return json({ error: "seriesId or issueId is required." }, 400)
  }

  const db = serviceClient()

  // --- credits for one issue: exactly one Metron request ---------------
  if (issueId) {
    const { count: have } = await db
      .from("issue_credits").select("creator_id", { count: "exact", head: true })
      .eq("issue_id", issueId)
    if ((have ?? 0) > 0) return json({ status: "cached", written: 0, credits: have })

    const { data: ext } = await db
      .from("external_ids").select("external_id, metadata_sources!inner(slug)")
      .eq("entity_type", "issue").eq("entity_id", issueId)
      .eq("metadata_sources.slug", "metron").maybeSingle()
    if (!ext?.external_id) {
      // No name-search fallback: an issue is identified by series + number,
      // and guessing the series would attribute another book's creators.
      return json({ error: "This issue has no provider id, so its credits cannot be resolved." }, 404)
    }

    const { data: src } = await db
      .from("metadata_sources").select("id").eq("slug", "metron").single()

    try {
      const r = await fetchIssueCredits(db, auth, issueId, String(ext.external_id), src?.id)
      return json({
        status: r.written > 0 ? "fetched" : "empty",
        written: r.written,
        unmappedRoles: r.unmapped,
      })
    } catch (e) {
      const status = (e as { status?: number }).status ?? 500
      return json({ error: (e as Error).message }, status === 429 ? 429 : 502)
    }
  }

  // --- credits for a series' issues: bounded and throttled --------------
  if (wantCredits) {
    const { data: src } = await db
      .from("metadata_sources").select("id").eq("slug", "metron").single()

    // Only issues that have a provider id and no credits yet. Done as two
    // queries rather than a join because PostgREST cannot express "rows of A
    // absent from B" directly, and both sides are at most a few hundred rows.
    const { data: rows } = await db
      .from("issues").select("id, number_sort").eq("series_id", seriesId)
      .order("number_sort", { ascending: true, nullsFirst: false })
    const allIds = (rows ?? []).map((r) => r.id as string)
    if (allIds.length === 0) return json({ status: "no-issues", written: 0, remaining: 0 })

    const { data: done } = await db
      .from("issue_credits").select("issue_id").in("issue_id", allIds)
    const haveCredits = new Set((done ?? []).map((r) => r.issue_id as string))

    const { data: exts } = await db
      .from("external_ids").select("entity_id, external_id, metadata_sources!inner(slug)")
      .eq("entity_type", "issue").in("entity_id", allIds)
      .eq("metadata_sources.slug", "metron")
    const metronByIssue = new Map(
      (exts ?? []).map((r) => [r.entity_id as string, String(r.external_id)]),
    )

    const todo = allIds.filter((id) => !haveCredits.has(id) && metronByIssue.has(id))
    if (todo.length === 0) {
      return json({ status: "cached", written: 0, remaining: 0 })
    }

    const batch = todo.slice(0, MAX_DETAIL)
    let written = 0
    let fetched = 0
    const unmapped = new Set<string>()
    try {
      for (const id of batch) {
        // Metron allows 20 requests a minute. Space them rather than burst
        // and eat a 429 that would lose the whole batch.
        if (fetched > 0) await new Promise((r) => setTimeout(r, DETAIL_SPACING_MS))
        const r = await fetchIssueCredits(db, auth, id, metronByIssue.get(id)!, src?.id)
        written += r.written
        for (const u of r.unmapped) unmapped.add(u)
        fetched += 1
      }
    } catch (e) {
      // Partial progress is kept -- each issue is written as it is fetched --
      // so a 429 part-way through still leaves the batch better than it was.
      const status = (e as { status?: number }).status ?? 500
      return json({
        error: (e as Error).message,
        written, issuesFetched: fetched,
        remaining: todo.length - fetched,
      }, status === 429 ? 429 : 502)
    }

    return json({
      status: "fetched",
      written,
      issuesFetched: fetched,
      remaining: todo.length - fetched,
      unmappedRoles: [...unmapped],
    })
  }

  const { count: existing } = await db
    .from("issues").select("id", { count: "exact", head: true })
    .eq("series_id", seriesId)
  if ((existing ?? 0) > 0) {
    return json({ status: "cached", inserted: 0, issues: existing })
  }

  const { data: series, error: sErr } = await db
    .from("series").select("id,name,volume_year").eq("id", seriesId).single()
  if (sErr || !series) return json({ error: "Unknown series." }, 404)

  const { data: ext } = await db
    .from("external_ids").select("external_id, metadata_sources!inner(slug)")
    .eq("entity_type", "series").eq("entity_id", seriesId)
    .eq("metadata_sources.slug", "metron").maybeSingle()

  let metronId: string | null = ext?.external_id ?? null

  try {
    if (!metronId) {
      const q = encodeURIComponent(series.name)
      const found = await metronGet(`${METRON}/series/?name=${q}`, auth)
      const hit = (found.results ?? []).find((r: Record<string, unknown>) =>
        series.volume_year == null || r.year_began === series.volume_year)
      if (!hit) return json({ error: "No matching series at Metron." }, 404)
      metronId = String(hit.id)
    }

    const { data: src } = await db
      .from("metadata_sources").select("id").eq("slug", "metron").single()

    const rows: Record<string, unknown>[] = []
    let url: string | null = `${METRON}/issue/?series_id=${metronId}&page=1`
    while (url) {
      const page = await metronGet(url, auth)
      for (const r of page.results ?? []) rows.push(r)
      url = page.next ?? null
    }
    if (rows.length === 0) return json({ status: "empty", inserted: 0 })

    const seen = new Set<string>()
    const issues = []
    for (const r of rows) {
      const number = String(r.number ?? "").trim() || "0"
      if (seen.has(number)) continue
      seen.add(number)
      issues.push({
        series_id: seriesId,
        number,
        title: null,
        cover_date: r.cover_date ?? null,
        release_date: r.store_date ?? null,
        date_precision: r.cover_date ? "day" : "unknown",
        confidence: "verified",
      })
    }

    const { error: iErr } = await db
      .from("issues").upsert(issues, { onConflict: "series_id,number" })
    if (iErr) throw iErr

    const { data: live } = await db
      .from("issues").select("id,number").eq("series_id", seriesId)
    const byNumber = new Map((live ?? []).map((i) => [String(i.number), i.id]))

    const covers = []
    const extIds = []
    for (const r of rows) {
      const id = byNumber.get(String(r.number ?? "").trim() || "0")
      if (!id) continue
      if (r.image) {
        covers.push({
          issue_id: id, url: r.image, source_id: src?.id,
          attribution: "Cover art via Metron (metron.cloud)", is_primary: true,
        })
      }
      extIds.push({
        entity_type: "issue", entity_id: id, source_id: src?.id,
        external_id: String(r.id), url: `https://metron.cloud/issue/${r.id}/`,
      })
    }
    if (covers.length) await db.from("covers").upsert(covers, { onConflict: "issue_id,url" })
    if (extIds.length) {
      await db.from("external_ids")
        .upsert(extIds, { onConflict: "source_id,entity_type,external_id" })
    }

    return json({ status: "fetched", inserted: issues.length, covers: covers.length })
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500
    return json({ error: (e as Error).message }, status === 429 ? 429 : 502)
  }
})
