import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

/**
 * Link a character to the series they appear in, on demand.
 *
 * Same bargain as fetch-series-issues: pre-building this for 46,036
 * characters would be tens of thousands of requests for pages nobody opens.
 * Doing it when a character page is actually viewed costs one request for a
 * minor character and about six for Doctor Doom, who appears in 557 series.
 *
 * /series/?character_id= is used rather than /issue/?character_id= because it
 * answers the question directly -- 6 pages instead of 16 for Doom -- and maps
 * straight onto series_characters, which is what the character page reads.
 *
 * Honesty: that endpoint says a character APPEARS in a series. It does not
 * say in what capacity, so every row is written with role 'unknown' rather
 * than the column's 'starring' default, which would assert something no
 * source supports.
 */

const METRON = "https://metron.cloud/api"
const UA = "Storyline/0.1 (catalog ingestion; contact via repository owner)"
const MAX_PAGES = 20   // 2,000 series; nobody appears in more, and it bounds a runaway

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

  const characterId = (body?.characterId as string | undefined) ?? null
  if (!characterId) return json({ error: "characterId is required." }, 400)

  const auth = metronAuth()
  if (!auth) return json({ error: "Metron credentials are not configured." }, 503)

  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  )

  const { count: existing } = await db
    .from("series_characters").select("series_id", { count: "exact", head: true })
    .eq("character_id", characterId)
  if ((existing ?? 0) > 0) {
    return json({ status: "cached", linked: 0, series: existing })
  }

  const { data: ext } = await db
    .from("external_ids").select("external_id, metadata_sources!inner(slug)")
    .eq("entity_type", "character").eq("entity_id", characterId)
    .eq("metadata_sources.slug", "metron").maybeSingle()

  // No name-search fallback on purpose. Character names collide constantly
  // across publishers and eras, so guessing by name would link the wrong
  // person's comics -- worse than an empty page.
  if (!ext?.external_id) {
    return json({ error: "This character has no provider id, so its series cannot be resolved." }, 404)
  }

  try {
    const metronSeriesIds: string[] = []
    let url: string | null = `${METRON}/series/?character_id=${ext.external_id}&page=1`
    let pages = 0
    while (url && pages < MAX_PAGES) {
      const page = await metronGet(url, auth)
      for (const r of page.results ?? []) metronSeriesIds.push(String(r.id))
      url = page.next ?? null
      pages += 1
    }
    if (metronSeriesIds.length === 0) return json({ status: "empty", linked: 0 })

    // Map provider ids to ours. Chunked because the id list can run to
    // hundreds and PostgREST puts the whole `in` list in the URL.
    const ours: string[] = []
    for (let i = 0; i < metronSeriesIds.length; i += 200) {
      const chunk = metronSeriesIds.slice(i, i + 200)
      const { data } = await db
        .from("external_ids").select("entity_id, external_id")
        .eq("entity_type", "series").in("external_id", chunk)
      for (const row of data ?? []) ours.push(row.entity_id as string)
    }
    if (ours.length === 0) return json({ status: "unmatched", linked: 0, found: metronSeriesIds.length })

    const rows = [...new Set(ours)].map((sid) => ({
      series_id: sid, character_id: characterId, role: "unknown",
    }))
    const { error } = await db
      .from("series_characters").upsert(rows, { onConflict: "series_id,character_id" })
    if (error) throw error

    return json({
      status: "fetched",
      linked: rows.length,
      providerSeries: metronSeriesIds.length,
      truncated: pages >= MAX_PAGES,
    })
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500
    return json({ error: (e as Error).message }, status === 429 ? 429 : 502)
  }
})
