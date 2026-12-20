/**
 * Import a whole playlist of named journeys from one paste.
 *
 *   text -> parsePlaylistImport()  : where the headings are
 *        -> matchParsedEntries()   : the same matcher a single order uses
 *        -> resolveIssues()        : the same issue resolution
 *        -> create_playlist_with_journeys() : one statement, one transaction
 *
 * Nothing new is guessed here. Every judgement about what a line means already
 * lives in parseReadingOrder and matchEntries; this module only keeps each
 * line with the journey it was written under, and writes the result in one
 * transaction so a long import cannot strand a half-built playlist.
 */
import { supabase } from '@/lib/supabase'
import {
  matchParsedEntries, resolveIssues, ensureIssues, CONFIDENT,
  type MatchedEntry, type CandidateCache,
} from '@/lib/importOrder'
import { parsePlaylistImport, isPlaylistShaped, type ParsedPlaylistDoc } from '@/lib/parsePlaylistImport'

export interface JourneyDraft {
  /** Stable client-side key; never sent to the database. */
  key: string
  title: string
  description: string | null
  rows: MatchedEntry[]
  /** How the heading was found, so the preview can say so. */
  source: 'markdown' | 'layout' | 'loose'
}

export interface PlaylistDraft {
  name: string
  description: string | null
  journeys: JourneyDraft[]
}

export interface DraftTotals {
  journeys: number
  matched: number
  issues: number
  skipped: number
  missing: number
  uncertain: number
}

/** Run `work` over `items` a few at a time, preserving order. */
async function pooled<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = next
      next += 1
      if (i >= items.length) return
      out[i] = await work(items[i])
    }
  })
  await Promise.all(runners)
  return out
}

/**
 * Parse, match and resolve a pasted playlist.
 *
 * `onProgress` is called as each journey finishes, because a nine-journey
 * paste is a few hundred catalog lookups and a progress-free spinner for that
 * long reads as a hang.
 */
export async function matchPlaylistImport(
  text: string,
  onProgress?: (done: number, total: number) => void,
): Promise<{ doc: ParsedPlaylistDoc; draft: PlaylistDraft }> {
  const doc = parsePlaylistImport(text)

  const sections: { key: string; title: string; entries: ReturnType<typeof parsePlaylistImport>['loose']; source: JourneyDraft['source'] }[] = []
  if (doc.loose.length > 0) {
    sections.push({
      key: 'loose',
      // Lines that came before any heading are still real reading; they get a
      // section the user can name rather than being dropped.
      title: doc.journeys.length ? 'Unsorted' : (doc.playlistName ?? 'Reading order'),
      entries: doc.loose,
      source: 'loose',
    })
  }
  doc.journeys.forEach((journey, i) => {
    if (journey.entries.length === 0) return   // a heading with nothing under it
    sections.push({ key: `j${i}`, title: journey.title, entries: journey.entries, source: journey.source })
  })

  // One cache across every journey: the same series is asked about repeatedly
  // in a playlist, and each ask is a trigram scan over the whole catalog.
  const cache: CandidateCache = new Map()
  const journeys: JourneyDraft[] = []
  let done = 0

  for (const section of sections) {
    const matched = await matchParsedEntries(section.entries, cache)

    // Fetch each distinct series' issues once, not once per line, so a journey
    // that names six issues of one series costs one Metron request.
    const seriesIds = [...new Set(
      matched.map((r) => (r.chosen !== null ? r.candidates[r.chosen]?.id : null)).filter(Boolean) as string[],
    )]
    await pooled(seriesIds, 3, (id) => ensureIssues(id).catch(() => false))

    const rows = await pooled(matched, 6, (row) => resolveIssues(row))
    journeys.push({
      key: section.key,
      title: section.title,
      description: null,
      rows,
      source: section.source,
    })
    done += 1
    onProgress?.(done, sections.length)
  }

  return {
    doc,
    draft: {
      name: doc.playlistName ?? '',
      description: doc.description,
      journeys,
    },
  }
}

export function draftTotals(draft: PlaylistDraft): DraftTotals {
  let matched = 0, issues = 0, skipped = 0, missing = 0, uncertain = 0
  for (const journey of draft.journeys) {
    for (const row of journey.rows) {
      if (row.chosen === null) { skipped += 1; continue }
      matched += 1
      issues += row.resolvedIssueIds.length
      missing += row.missingIssueNumbers.length
      if ((row.candidates[row.chosen]?.score ?? 0) < CONFIDENT) uncertain += 1
    }
  }
  return {
    journeys: draft.journeys.filter((j) => j.rows.some((r) => r.chosen !== null)).length,
    matched, issues, skipped, missing, uncertain,
  }
}

/** The journey_entries rows one confirmed journey turns into, in paste order. */
function entriesFor(rows: MatchedEntry[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  for (const row of rows) {
    if (row.chosen === null) continue
    const series = row.candidates[row.chosen]
    if (row.resolvedIssueIds.length === 0) {
      // No issues in the catalog for this series yet: record the series itself
      // so the entry is not lost, and say why in the note rather than
      // inventing issue rows that do not exist.
      out.push({
        kind: 'series',
        series_id: series.id,
        note: row.wholeSeries ? null : `Issues ${row.issueNumbers.join(', ')} — not in the catalog yet`,
      })
      continue
    }
    for (const issueId of row.resolvedIssueIds) {
      out.push({ kind: 'issue', issue_id: issueId })
    }
  }
  return out
}

export interface PlaylistImportResult {
  playlistId: string
  journeys: { journeyId: string; slug: string; title: string; entries: number }[]
  entriesWritten: number
}

/**
 * Write the confirmed draft: one playlist, its journeys, their entries and the
 * membership rows, in a single transaction.
 */
export async function buildPlaylistWithJourneys(
  name: string,
  draft: PlaylistDraft,
  folderId: string | null = null,
): Promise<PlaylistImportResult> {
  const payload = draft.journeys
    .map((journey) => ({
      title: journey.title.trim() || 'Untitled journey',
      description: journey.description,
      entries: entriesFor(journey.rows),
    }))
    .filter((journey) => journey.entries.length > 0)

  if (payload.length === 0) {
    throw new Error('Nothing to import: no journey has a confirmed issue in it.')
  }

  const { data, error } = await supabase.rpc('create_playlist_with_journeys', {
    p_name: name.trim() || 'Imported playlist',
    p_journeys: payload,
    p_description: draft.description,
    p_folder_id: folderId,
  })
  if (error) throw error

  const rows = (data ?? []) as {
    playlist_id: string; journey_id: string; journey_slug: string
    journey_title: string; entries: number
  }[]
  if (rows.length === 0) throw new Error('The import wrote nothing. Nothing was saved.')

  return {
    playlistId: rows[0].playlist_id,
    journeys: rows.map((r) => ({
      journeyId: r.journey_id, slug: r.journey_slug, title: r.journey_title, entries: r.entries,
    })),
    entriesWritten: rows.reduce((n, r) => n + r.entries, 0),
  }
}

export { isPlaylistShaped }
