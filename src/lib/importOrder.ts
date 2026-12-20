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
  /** Several volumes matched equally well, so the user must choose. */
  ambiguous?: boolean
  /** Issue numbers that exist in the catalog for the chosen series. */
  resolvedIssueIds: string[]
  /** Issue numbers the line asked for that the catalog does not have. */
  missingIssueNumbers: string[]
}

/** Above this the top candidate is pre-selected; below it the user must look. */
export const CONFIDENT = 0.8

/**
 * One cache per import run, not a module-level one.
 *
 * A playlist paste repeats the same handful of series across its journeys --
 * a Spider-Man playlist asks about "The Amazing Spider-Man (1963)" in six of
 * them -- and each ask is a round trip plus a trigram scan over 18,149 series.
 * Scoping the cache to the run means a re-import after the catalog has grown
 * still sees the new rows.
 */
export type CandidateCache = Map<string, SeriesCandidate[]>

async function candidatesFor(
  q: string, yearHint: number | null, cache?: CandidateCache,
): Promise<SeriesCandidate[]> {
  const key = `${q.toLowerCase()}|${yearHint ?? ''}`
  const hit = cache?.get(key)
  if (hit) return hit
  const { data, error } = await supabase.rpc('match_series_candidates', {
    q, year_hint: yearHint, limit_n: 6,
  })
  if (error) throw error
  const rows = (data ?? []) as SeriesCandidate[]
  cache?.set(key, rows)
  return rows
}

const score = (c: SeriesCandidate[]) => c[0]?.score ?? 0

/** Scores this close apart are a tie, not a ranking. */
export const TIE = 0.02

/**
 * Do several volumes match equally well?
 *
 * "Avengers" matches the 1998, 2010, 2013 and 2018 runs at exactly 1.00. The
 * trigram matcher is right -- they are all called Avengers -- so the top of
 * that list is arbitrary, and presenting it as a 100% match is a coin flip
 * dressed as certainty. A line like that has to be asked about, not guessed.
 */
export function isTied(c: SeriesCandidate[]): boolean {
  return c.length > 1 && c[0].score - c[1].score < TIE
}

/** Pre-select only when the match is both strong AND unambiguous. */
export function autoSelect(c: SeriesCandidate[]): boolean {
  return c.length > 0 && c[0].score >= CONFIDENT && !isTied(c)
}

/**
 * Shortened forms of a name to retry when the full one matches poorly.
 *
 * Colon-stripping comes first and only applies on retry, so "Star Wars: Vader
 * Down" -- which matches outright -- is never reduced to "Star Wars".
 */
function nameVariants(name: string): string[] {
  const out: string[] = []
  let n = name
  while (n.includes(':')) {
    n = n.slice(0, n.lastIndexOf(':')).trim()
    if (n.length >= 3) out.push(n)
  }
  const words = name.split(/\s+/)
  for (let drop = 1; drop < Math.min(words.length, 5); drop += 1) {
    const shorter = words.slice(drop).join(' ')
    if (shorter.length < 3) break
    out.push(shorter)
  }
  return [...new Set(out)]
}

/**
 * Match already-parsed lines against the catalog.
 *
 * Split out from matchEntries so a playlist import can run the SAME matcher
 * over each journey's lines -- the retry-on-shortened-name behaviour, the tie
 * detection and the confidence threshold are the ones a single-order paste
 * gets, not a second implementation that drifts from it.
 */
export async function matchParsedEntries(
  parsed: ParsedEntry[], cache: CandidateCache = new Map(),
): Promise<MatchedEntry[]> {
  const out: MatchedEntry[] = []

  for (const p of parsed) {
    if (p.problem) {
      out.push({ ...p, candidates: [], chosen: null, resolvedIssueIds: [], missingIssueNumbers: [] })
      continue
    }
    let candidates = await candidatesFor(p.seriesName, p.volumeYear, cache)

    // A weak top score usually means the line carries an arc label as well as
    // a title, which crossover orders do constantly, at either end:
    //   "Time Runs Out Avengers #35-44"      -> 0.35, "Avengers" -> 1.00
    //   "Fantastic Four: Unthinkable #67-70" -> 0.39, "Fantastic Four" -> 1.00
    // Retry on shortened forms and keep the best. Only runs for lines that
    // already failed, so a clean paste costs nothing extra.
    if (score(candidates) < CONFIDENT) {
      for (const variant of nameVariants(p.seriesName)) {
        const alt = await candidatesFor(variant, p.volumeYear, cache)
        if (score(alt) > score(candidates)) candidates = alt
        if (score(candidates) >= CONFIDENT) break
      }
    }

    out.push({
      ...p,
      candidates,
      chosen: autoSelect(candidates) ? 0 : null,
      ambiguous: isTied(candidates),
      resolvedIssueIds: [],
      missingIssueNumbers: [],
    })
  }
  return out
}

export async function matchEntries(text: string): Promise<MatchedEntry[]> {
  return matchParsedEntries(parseReadingOrder(text))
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

/**
 * Make sure a story arc's issue membership is linked, fetching it from Metron
 * on demand if not.
 *
 * Linking all 2,269 arcs up front would be thousands of requests for
 * crossovers nobody opens; an arc someone actually names costs one request.
 *
 * Returns true if any membership exists afterwards. A failure is non-fatal:
 * the arc still renders, just without its issue list. Note that the arc may
 * legitimately end up with fewer issues than the source lists, because only
 * issues already in the catalog can be linked -- the function reports that
 * gap, and the page says so rather than implying the arc is that short.
 */
export async function ensureArcIssues(arcId: string): Promise<boolean> {
  const { count } = await supabase
    .from('story_arc_issues').select('issue_id', { count: 'exact', head: true })
    .eq('story_arc_id', arcId)
  if ((count ?? 0) > 0) return true

  const { data, error } = await supabase.functions.invoke('fetch-arc-issues', {
    body: { arcId },
  })
  if (error) {
    console.warn('on-demand arc issue link failed', error)
    return false
  }
  return (data?.linked ?? 0) > 0 || data?.status === 'cached'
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
  folderId: string | null = null,
): Promise<ImportResult> {
  const playlist = await db.createPlaylist(userId, name, 'manual', folderId, description)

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

/* ------------------------------------------------------------------ */
/* Composing a journey by hand                                        */
/* ------------------------------------------------------------------ */

/**
 * Resolve a series to its issue ids in reading order, fetching from Metron on
 * demand if the catalog has not cached them yet.
 *
 * Returns an empty array when the series genuinely has no issues available --
 * the caller then records the series itself rather than inventing issues.
 */
async function seriesIssueIds(seriesId: string): Promise<string[]> {
  await ensureIssues(seriesId)
  const { data, error } = await supabase
    .from('issues').select('id,number_sort')
    .eq('series_id', seriesId)
    .order('number_sort', { ascending: true, nullsFirst: false })
  if (error) throw error
  return (data ?? []).map((r) => r.id as string)
}

/** How a series was added, so the caller can report it honestly. */
export interface AddedToJourney {
  added: number
  /** True when no issues were available and the series itself was recorded. */
  asSeries: boolean
}

/**
 * Append a whole series to a journey version, as issues where we have them.
 *
 * `afterSeq` null appends; 0 inserts at the top. Issues rather than a single
 * series row wherever possible, because progress is tracked per issue and a
 * reading order is a sequence of things you read, not a list of titles.
 */
export async function addSeriesToJourney(
  versionId: string, seriesId: string, afterSeq: number | null = null,
): Promise<AddedToJourney> {
  const ids = await seriesIssueIds(seriesId)
  if (ids.length === 0) {
    await db.addJourneyEntries(versionId, afterSeq, [{ kind: 'series', series_id: seriesId }])
    return { added: 1, asSeries: true }
  }
  const n = await db.addJourneyEntries(
    versionId, afterSeq, ids.map((id) => ({ kind: 'issue' as const, issue_id: id })),
  )
  return { added: n, asSeries: false }
}

/** Append specific issues to a journey version, in the order given. */
export async function addIssuesToJourney(
  versionId: string, issueIds: string[], afterSeq: number | null = null,
): Promise<number> {
  if (issueIds.length === 0) return 0
  return db.addJourneyEntries(
    versionId, afterSeq, issueIds.map((id) => ({ kind: 'issue' as const, issue_id: id })),
  )
}

/**
 * Create a journey from a single series -- the "start a reading order here"
 * path, as opposed to pasting a whole order.
 */
export async function createJourneyFromSeries(
  userId: string, title: string, seriesId: string,
): Promise<{ journeyId: string; slug: string; added: number }> {
  const slug = await uniqueJourneySlug(userId, slugify(title))

  const { data: journey, error: jErr } = await supabase
    .from('journeys').insert({ user_id: userId, slug, title }).select().single()
  if (jErr) throw jErr

  const { data: version, error: vErr } = await supabase
    .from('journey_versions')
    .insert({ journey_id: journey.id, version: 1, is_current: true,
              changelog: 'Started from a series.' })
    .select().single()
  if (vErr) throw vErr

  const res = await addSeriesToJourney(version.id, seriesId, null)
  return { journeyId: journey.id, slug, added: res.added }
}

/**
 * A slug unique among the caller's journeys AND the curated ones.
 *
 * Slug uniqueness in the database is per-user and, separately, among curated
 * journeys -- but a journey is looked up by slug alone, so two readable rows
 * sharing one would be ambiguous.
 */
async function uniqueJourneySlug(userId: string, base: string): Promise<string> {
  const { data } = await supabase
    .from('journeys').select('slug,user_id')
    .or(`user_id.is.null,user_id.eq.${userId}`)
  const taken = new Set((data ?? []).map((r) => r.slug as string))
  if (!taken.has(base)) return base
  for (let n = 2; n < 500; n += 1) {
    const candidate = `${base}-${n}`
    if (!taken.has(candidate)) return candidate
  }
  return `${base}-${Date.now()}`
}
