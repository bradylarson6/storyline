/**
 * Turn a pasted reading order into an ordered playlist.
 *
 * Three stages, all deterministic:
 *   1. parseReadingOrder()      text -> structured lines
 *   2. matchEntries()           lines -> ranked catalog candidates
 *   3. buildPlaylist()          confirmed choices -> playlist_entries
 *
 * The user confirms anything the matcher is unsure about. Nothing is written
 * on a guess: a line with no acceptable match is skipped and reported, never
 * silently dropped or approximated.
 */
import { supabase } from '@/lib/supabase'
import { parseReadingOrder, type ParsedEntry } from '@/lib/parseReadingOrder'
import * as db from '@/lib/db'

export interface SeriesCandidate {
  id: string
  slug: string
  name: string
  volume_year: number | null
  publisher_name: string | null
  issue_count: number | null
  status: string
  score: number
}

export interface MatchedEntry extends ParsedEntry {
  candidates: SeriesCandidate[]
  /** Index into candidates the user has accepted, or null to skip the line. */
  chosen: number | null
  /** Issue numbers that exist in the catalog for the chosen series. */
  resolvedIssueIds: string[]
  /** Issue numbers the line asked for that the catalog does not have. */
  missingIssueNumbers: string[]
}

/** Above this the top candidate is pre-selected; below it the user must look. */
export const CONFIDENT = 0.8

export async function matchEntries(text: string): Promise<MatchedEntry[]> {
  const parsed = parseReadingOrder(text)
  const out: MatchedEntry[] = []

  for (const p of parsed) {
    if (p.problem) {
      out.push({ ...p, candidates: [], chosen: null, resolvedIssueIds: [], missingIssueNumbers: [] })
      continue
    }
    const { data, error } = await supabase.rpc('match_series_candidates', {
      q: p.seriesName, year_hint: p.volumeYear, limit_n: 6,
    })
    if (error) throw error
    const candidates = (data ?? []) as SeriesCandidate[]
    out.push({
      ...p,
      candidates,
      chosen: candidates.length && candidates[0].score >= CONFIDENT ? 0 : null,
      resolvedIssueIds: [],
      missingIssueNumbers: [],
    })
  }
  return out
}

/**
 * Resolve the chosen series' issue numbers to real issue ids.
 * Anything the catalog lacks is reported rather than invented.
 */

/**
 * Make sure a series' issues are in the catalog, fetching them from Metron on
 * demand if not.
 *
 * Pre-harvesting all 18,149 series would be ~2,400 requests at Metron's 20/min
 * ceiling, for comics nobody may open. Fetching on demand costs one or two
 * requests and only for series someone actually named. Credentials live in the
 * Edge Function, never the browser.
 *
 * Returns true if issues are present afterwards. A failure is non-fatal: the
 * caller still shows the series, just without an issue list.
 */
export async function ensureIssues(seriesId: string): Promise<boolean> {
  const { count } = await supabase
    .from('issues').select('id', { count: 'exact', head: true })
    .eq('series_id', seriesId)
  if ((count ?? 0) > 0) return true

  const { data, error } = await supabase.functions.invoke('fetch-series-issues', {
    body: { seriesId },
  })
  if (error) {
    console.warn('on-demand issue fetch failed', error)
    return false
  }
  return (data?.inserted ?? 0) > 0 || data?.status === 'cached'
}

export async function resolveIssues(entry: MatchedEntry): Promise<MatchedEntry> {
  if (entry.chosen === null) return { ...entry, resolvedIssueIds: [], missingIssueNumbers: [] }
  const series = entry.candidates[entry.chosen]

  // Pull this series' issues from Metron if we have not cached them yet, so an
  // imported order works against the whole catalog rather than only what has
  // already been harvested.
  await ensureIssues(series.id)

  if (entry.wholeSeries) {
    const { data, error } = await supabase
      .from('issues').select('id,number,number_sort')
      .eq('series_id', series.id)
      .order('number_sort', { ascending: true, nullsFirst: false })
    if (error) throw error
    return { ...entry, resolvedIssueIds: (data ?? []).map((r) => r.id as string), missingIssueNumbers: [] }
  }

  const { data, error } = await supabase
    .from('issues').select('id,number,number_sort')
    .eq('series_id', series.id)
    .in('number', entry.issueNumbers)
    .order('number_sort', { ascending: true, nullsFirst: false })
  if (error) throw error

  const found = new Map((data ?? []).map((r) => [String(r.number), r.id as string]))
  const ids: string[] = []
  const missing: string[] = []
  for (const n of entry.issueNumbers) {
    const id = found.get(n)
    if (id) ids.push(id)
    else missing.push(n)
  }
  return { ...entry, resolvedIssueIds: ids, missingIssueNumbers: missing }
}

export interface ImportResult {
  playlistId: string
  entriesWritten: number
  linesSkipped: number
  issuesMissing: number
}

/**
 * Write the confirmed order into a new playlist.
 *
 * `position` is assigned strictly in pasted order across every line, so a
 * crossover that alternates between two series keeps its exact sequence.
 * `group_series_id` is set so the UI can still collapse by series without
 * disturbing that order -- the display/sequence split the schema is built on.
 */
export async function buildPlaylist(
  userId: string, name: string, entries: MatchedEntry[], description: string | null = null,
): Promise<ImportResult> {
  const playlist = await db.createPlaylist(userId, name, 'manual', null, description)

  const rows: Record<string, unknown>[] = []
  let position = 0
  let skipped = 0
  let missing = 0

  for (const e of entries) {
    if (e.chosen === null) { skipped += 1; continue }
    missing += e.missingIssueNumbers.length
    const series = e.candidates[e.chosen]

    if (e.resolvedIssueIds.length === 0) {
      // No issues in the catalog yet: record the series itself so the entry is
      // not lost, and so it fills in once the issue harvest lands.
      rows.push({
        playlist_id: playlist.id, position: (position += 1),
        kind: 'series', series_id: series.id, group_series_id: series.id,
        include: e.wholeSeries ? 'whole_series' : 'selected_issues',
      })
      continue
    }
    for (const issueId of e.resolvedIssueIds) {
      rows.push({
        playlist_id: playlist.id, position: (position += 1),
        kind: 'issue', issue_id: issueId, group_series_id: series.id,
        include: 'selected_issues',
      })
    }
  }

  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from('playlist_entries').insert(rows.slice(i, i + 500))
    if (error) throw error
  }

  return { playlistId: playlist.id, entriesWritten: rows.length, linesSkipped: skipped, issuesMissing: missing }
}


export interface JourneyResult {
  journeySlug: string
  journeyId: string
  entriesWritten: number
  linesSkipped: number
  issuesMissing: number
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '').slice(0, 110) || 'journey'
}

/**
 * Write the confirmed order as a user-authored journey.
 *
 * Same sequencing guarantee as a curated journey: `seq` is assigned strictly in
 * pasted order across every line, so an interleaved crossover keeps its exact
 * reading sequence. The journey is created at version 1 and marked current;
 * later edits should add a version rather than mutate this one, so a reader
 * partway through is never silently reordered.
 */
export async function buildJourney(
  userId: string,
  title: string,
  entries: MatchedEntry[],
  description: string | null = null,
): Promise<JourneyResult> {
  const slug = slugify(title)

  const { data: journey, error: jErr } = await supabase
    .from('journeys')
    .insert({ user_id: userId, slug, title, description })
    .select().single()
  if (jErr) throw jErr

  const { data: version, error: vErr } = await supabase
    .from('journey_versions')
    .insert({ journey_id: journey.id, version: 1, is_current: true,
              changelog: 'Imported from a pasted reading order.' })
    .select().single()
  if (vErr) throw vErr

  const rows: Record<string, unknown>[] = []
  let seq = 0
  let skipped = 0
  let missing = 0

  for (const e of entries) {
    if (e.chosen === null) { skipped += 1; continue }
    missing += e.missingIssueNumbers.length
    const series = e.candidates[e.chosen]

    if (e.resolvedIssueIds.length === 0) {
      rows.push({
        version_id: version.id, seq: (seq += 1), level: 'essential',
        optional: false, kind: 'series', series_id: series.id,
        note: e.wholeSeries ? null : `Issues ${e.issueNumbers.join(', ')} - not yet in the catalog`,
      })
      continue
    }
    for (const issueId of e.resolvedIssueIds) {
      rows.push({
        version_id: version.id, seq: (seq += 1), level: 'essential',
        optional: false, kind: 'issue', issue_id: issueId,
      })
    }
  }

  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase.from('journey_entries').insert(rows.slice(i, i + 500))
    if (error) throw error
  }

  return {
    journeySlug: slug, journeyId: journey.id,
    entriesWritten: rows.length, linesSkipped: skipped, issuesMissing: missing,
  }
}
