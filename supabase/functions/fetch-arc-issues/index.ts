import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

/**
 * Link a story arc to the issues that make it up, on demand.
 *
 * Same bargain as fetch-character-series: pre-building membership for 2,269
 * arcs would be thousands of requests for pages nobody opens. Doing it when
 * an arc is actually viewed costs one request for Vader Down (6 issues) and
 * three for Secret Wars (253).
 *
 * ENDPOINT, and a trap worth recording: `/issue/?arc_id=` does NOT work.
 * Metron's issue list silently ignores query parameters it does not
 * implement, so that URL returns the entire 188,909-issue catalog with a
 * 200 and looks for all the world like a successful filter. The nested
 * `/arc/{id}/issue_list/` route is the real one -- it returns exactly the 6
 * Vader Down issues -- and is what this function uses.
 *
 * ORDER, honestly labelled: `issue_list` comes back in cover-date order,
 * which is PUBLICATION order, not a curated reading order. `seq` records
 * that listing position so the arc renders in a stable, source-derived
 * sequence. Curated reading order is what journeys are for; nothing here
 * claims to supply one.
 *
 * MEMBERSHIP, honestly bounded: an issue is linked only if the catalog
 * already has it, matched by Metron issue id. Inserting the arc's missing
 * issues from these rows is tempting -- they carry series, number, dates and
 * cover art -- but it would leave a series holding one issue of forty, and
 * fetch-series-issues treats "this series has any issues" as "this series is
 * cached", so a partial insert would permanently truncate that series' issue
 * list. The response reports found vs linked so the gap is visible rather
 * than silent.
 */

const METRON = "https://metron.cloud/api"
const UA = "Storyline/0.1 (catalog ingestion; contact via repository owner)"
const MAX_PAGES = 20   // 2,000 issues; the largest arc is 253, and it bounds a runaway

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

function metronAuth(): string | null {
  // Trim defensively: a trailing newline from a dashboard paste is the single
  // most common cause of an opaque 401 here.
  const u = Deno.env.get("METRON_USERNAME")?.trim()
  const p = Deno.env.get("METRON_PASSWORD")?.trim()
  if (!u || !p) return null
  return "Basic " + btoa(`${u}:${p}`)
}

async function metronGet(url: string, auth: string) {
  const r = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": UA, Authorization: auth },
  })
  if (r.status === 429) {
    const wait = Number(r.headers.get("Retry-After") ?? 60)
    throw Object.assign(new Error(`Metron rate limit; retry in ${wait}s`), { status: 429 })
  }
  if (!r.ok) throw Object.assign(new Error(`Metron responded ${r.status}`), { status: r.status })
  return await r.json()
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors })

  let body: Record<string, unknown> = {}
  try { body = await req.json() } catch { /* handled below */ }

  const arcId = (body?.arcId as string | undefined) ?? null
  if (!arcId) return json({ error: "arcId is required." }, 400)

  const auth = metronAuth()
  if (!auth) return json({ error: "Metron credentials are not configured." }, 503)

  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  )

  const { count: existing } = await db
    .from("story_arc_issues").select("issue_id", { count: "exact", head: true })
    .eq("story_arc_id", arcId)
  if ((existing ?? 0) > 0) {
    return json({ status: "cached", linked: 0, issues: existing })
  }

  const { data: ext } = await db
    .from("external_ids").select("external_id, metadata_sources!inner(slug)")
    .eq("entity_type", "story_arc").eq("entity_id", arcId)
    .eq("metadata_sources.slug", "metron").maybeSingle()

  // No name-search fallback on purpose. Arc names collide hard -- Metron has
  // "Secret Wars", "Secret Wars (2015)", "Secret Wars II" and
  // "Secret Wars: Battleworld" -- so guessing by name would attach the wrong
  // crossover's issues, which is worse than an empty arc.
  if (!ext?.external_id) {
    return json({ error: "This arc has no provider id, so its issues cannot be resolved." }, 404)
  }

  try {
    // Provider issue ids in the order the source lists them.
    const metronIssueIds: string[] = []
    let url: string | null = `${METRON}/arc/${ext.external_id}/issue_list/?page=1`
    let pages = 0
    while (url && pages < MAX_PAGES) {
      const page = await metronGet(url, auth)
      for (const r of page.results ?? []) metronIssueIds.push(String(r.id))
      url = page.next ?? null
      pages += 1
    }
    if (metronIssueIds.length === 0) return json({ status: "empty", linked: 0 })

    // Map provider ids to ours. Chunked because an arc can run to hundreds of
    // issues and PostgREST puts the whole `in` list in the URL.
    const ours = new Map<string, string>()   // provider issue id -> our issue id
    for (let i = 0; i < metronIssueIds.length; i += 200) {
      const chunk = metronIssueIds.slice(i, i + 200)
      const { data } = await db
        .from("external_ids").select("entity_id, external_id")
        .eq("entity_type", "issue").in("external_id", chunk)
      for (const row of data ?? []) {
        ours.set(String(row.external_id), row.entity_id as string)
      }
    }
    if (ours.size === 0) {
      return json({ status: "unmatched", linked: 0, found: metronIssueIds.length })
    }

    // seq follows the provider's listing position, so the issues the catalog
    // is missing leave gaps rather than shifting everything after them into a
    // sequence the source never asserted.
    const rows: { story_arc_id: string; issue_id: string; seq: number }[] = []
    const written = new Set<string>()
    metronIssueIds.forEach((mid, i) => {
      const ourId = ours.get(mid)
      if (!ourId || written.has(ourId)) return
      written.add(ourId)
      rows.push({ story_arc_id: arcId, issue_id: ourId, seq: i + 1 })
    })

    const { error } = await db
      .from("story_arc_issues").upsert(rows, { onConflict: "story_arc_id,issue_id" })
    if (error) throw error

    return json({
      status: "fetched",
      linked: rows.length,
      found: metronIssueIds.length,
      missingFromCatalog: metronIssueIds.length - rows.length,
      truncated: pages >= MAX_PAGES,
    })
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500
    return json({ error: (e as Error).message }, status === 429 ? 429 : 502)
  }
})
