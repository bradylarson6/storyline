import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

/**
 * Fetch one series' issues from Metron on demand and cache them.
 *
 * Pre-harvesting the whole catalog means ~2,400 requests at Metron's 20/min
 * ceiling for comics nobody may ever open. Fetching when a series is actually
 * viewed costs one or two requests, and only for things someone cares about.
 *
 * Credentials never reach the client: METRON_USERNAME / METRON_PASSWORD are
 * Edge Function secrets, and writes use the service role.
 */

const METRON = "https://metron.cloud/api"
const UA = "Storyline/0.1 (catalog ingestion; contact via repository owner)"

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
  if (!seriesId) return json({ error: "seriesId is required." }, 400)

  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  )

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
