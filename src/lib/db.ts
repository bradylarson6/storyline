import { supabase } from './supabase'
import type {
  FilterState, RuleGroup, SearchHit, ReadingStatus, JourneyLevel,
  Playlist, Folder, PlaylistKind,
} from '@/types/db'

/* ------------------------------------------------------------------ */
/* Catalog reads. All public-read under RLS.                          */
/* ------------------------------------------------------------------ */

export async function globalSearch(
  q: string, limit = 40, { comicsOnly = false } = {},
): Promise<SearchHit[]> {
  const { data, error } = await supabase.rpc('search_catalog', { q, limit_n: limit })
  if (error) throw error
  const hits = (data ?? []) as SearchHit[]
  if (!comicsOnly) return hits

  const seriesIds = hits.filter((hit) => hit.kind === 'series').map((hit) => hit.id)
  if (!seriesIds.length) return hits.filter((hit) => hit.kind !== 'book')

  const { data: series, error: seriesError } = await supabase.from('series')
    .select('id').in('id', seriesIds).eq('media', 'comic')
  if (seriesError) throw seriesError
  const comicIds = new Set(series.map(({ id }) => id))
  return hits.filter((hit) => hit.kind !== 'book' && (hit.kind !== 'series' || comicIds.has(hit.id)))
}

export interface ExploreRow {
  id: string; slug: string; name: string
  volume_year: number | null; volume_label: string | null
  media: string; status: string; issue_count: number | null
  description: string | null
  beginner_friendly: boolean | null; standalone: boolean | null; is_essential: boolean | null
  confidence: string
  publisher_name: string | null; universe_name: string | null; universe_slug: string | null
  continuity_name: string | null; start_date: string | null; date_precision: string
  cover_url: string | null; cover_isbn13: string | null
  total_count: number
}

export async function exploreSeries(f: FilterState, limit = 48, offset = 0) {
  const { data, error } = await supabase.rpc('explore_series', {
    f: f as unknown as Record<string, unknown>, limit_n: limit, offset_n: offset,
  })
  if (error) throw error
  const rows = (data ?? []) as ExploreRow[]
  return { rows, total: rows.length ? Number(rows[0].total_count) : 0 }
}

export interface FacetValue { slug: string; n: number }
export interface Facets {
  universes: FacetValue[]; continuities: FacetValue[]; publishers: FacetValue[]
  media: FacetValue[]; statuses: FacetValue[]; genres: FacetValue[]
  themes: FacetValue[]; characters: FacetValue[]; creators: FacetValue[]
  ranges: {
    yearMin: number | null; yearMax: number | null
    issueCountMin: number | null; issueCountMax: number | null; total: number
  }
}

export async function exploreFacets(f: FilterState): Promise<Facets> {
  const { data, error } = await supabase.rpc('explore_facets', {
    f: f as unknown as Record<string, unknown>,
  })
  if (error) throw error
  return data as Facets
}

/** Slug -> display name, so facet chips read as names not slugs. */
export async function lookupNames() {
  const [u, c, p, g, t, ch, cr] = await Promise.all([
    supabase.from('universes').select('slug,name'),
    supabase.from('continuities').select('slug,name'),
    supabase.from('publishers').select('slug,name'),
    supabase.from('genres').select('slug,name'),
    supabase.from('themes').select('slug,name'),
    supabase.from('characters').select('slug,name').limit(4000),
    supabase.from('creators').select('slug,name').limit(4000),
  ])
  const m = new Map<string, string>()
  const add = (rows: { slug: string; name: string }[] | null) =>
    rows?.forEach((r) => m.set(r.slug, r.name))
  add(u.data); add(c.data); add(p.data); add(g.data); add(t.data); add(ch.data); add(cr.data)
  return m
}

/**
 * Display names for specific slugs. `lookupNames` caps characters and creators
 * at 4,000 rows each, but the catalog holds 46,036 characters and 20,208
 * creators, so anything outside that window rendered as a raw slug
 * ("jason-aaron") in a chip or a facet row. This resolves exactly the slugs on
 * screen, which is a bounded query however large the catalog grows.
 */
export async function lookupSlugNames(slugs: string[]) {
  const m = new Map<string, string>()
  if (!slugs.length) return m
  const [ch, cr] = await Promise.all([
    supabase.from('characters').select('slug,name').in('slug', slugs),
    supabase.from('creators').select('slug,name').in('slug', slugs),
  ])
  const add = (rows: { slug: string; name: string }[] | null) =>
    rows?.forEach((r) => m.set(r.slug, r.name))
  add(ch.data); add(cr.data)
  return m
}

export async function getSeriesBySlug(slug: string) {
  const { data, error } = await supabase
    .from('series_facets').select('*').eq('slug', slug).maybeSingle()
  if (error) throw error
  return data
}

export async function getSeriesIssues(seriesId: string) {
  const { data, error } = await supabase
    .from('readable_units')
    .select('issue_id,number,number_sort,title,issue_title,the_date,date_precision,page_count,cover_url,confidence')
    .eq('series_id', seriesId)
    .not('issue_id', 'is', null)
    .order('number_sort', { ascending: true, nullsFirst: false })
    .limit(600)
  if (error) throw error
  return data ?? []
}

export async function getSeriesCredits(seriesId: string) {
  const { data } = await supabase
    .from('series_credits')
    .select('role, creators(slug,name)')
    .eq('series_id', seriesId)
  return (data ?? []) as unknown as { role: string; creators: { slug: string; name: string } | null }[]
}

export async function getIssueCredits(issueId: string) {
  const { data } = await supabase
    .from('issue_credits')
    .select('role, creators(slug,name)')
    .eq('issue_id', issueId)
  return (data ?? []) as unknown as { role: string; creators: { slug: string; name: string } | null }[]
}

export async function getSeriesCharacters(seriesId: string) {
  const { data } = await supabase
    .from('series_characters')
    .select('role, characters(slug,name)')
    .eq('series_id', seriesId)
    .limit(60)
  return (data ?? []) as unknown as { role: string; characters: { slug: string; name: string } | null }[]
}

export async function getSeriesEditions(seriesId: string) {
  const { data } = await supabase
    .from('editions')
    .select('id,slug,title,format,isbn13,publication_date,date_precision,page_count,cover_url')
    .eq('series_id', seriesId)
    .order('publication_date', { ascending: true, nullsFirst: false })
  return data ?? []
}

export async function getCitations(entityType: string, entityId: string) {
  const { data } = await supabase
    .from('citations')
    .select('source_name,url,retrieved_at,note')
    .eq('entity_type', entityType).eq('entity_id', entityId)
  return data ?? []
}

export async function getCharacterBySlug(slug: string) {
  const { data, error } = await supabase
    .from('characters')
    .select('id,slug,name,intro,first_appearance_note,confidence,universes(slug,name)')
    .eq('slug', slug).maybeSingle()
  if (error) throw error
  return data
}

export async function getCharacterSeries(characterId: string) {
  const { data } = await supabase
    .from('series_characters')
    .select('role, series_id')
    .eq('character_id', characterId)
    .limit(200)
  const ids = (data ?? []).map((r) => r.series_id)
  if (!ids.length) return []
  const { data: s } = await supabase
    .from('series_facets').select('*').in('id', ids)
    .order('start_date', { ascending: true, nullsFirst: false })
  return s ?? []
}

/* ------------------------------------------------------------------ */
/* Story arcs                                                         */
/* ------------------------------------------------------------------ */

export async function getArcBySlug(slug: string) {
  const { data, error } = await supabase
    .from('story_arcs')
    .select('id,slug,name,description,confidence,series_id,universes(slug,name)')
    .eq('slug', slug).maybeSingle()
  if (error) throw error
  return data
}

/**
 * An arc's issues, in the sequence the provider lists them.
 *
 * Ordered by `story_arc_issues.seq`, which is Metron's cover-date listing
 * position -- publication order, not a curated reading order. Two queries
 * rather than a join because the issue rows come from `readable_units`, a
 * view PostgREST cannot embed through the link table.
 */
export async function getArcIssues(arcId: string) {
  const { data, error } = await supabase
    .from('story_arc_issues')
    .select('issue_id,seq')
    .eq('story_arc_id', arcId)
    .order('seq', { ascending: true })
    .limit(600)
  if (error) throw error
  const seq = new Map((data ?? []).map((r) => [r.issue_id as string, r.seq as number]))
  if (seq.size === 0) return []
  const { data: units, error: uErr } = await supabase
    .from('readable_units')
    .select('issue_id,series_slug,series_name,number,number_sort,title,issue_title,the_date,date_precision,page_count,cover_url,confidence')
    .in('issue_id', [...seq.keys()])
  if (uErr) throw uErr
  return (units ?? [])
    .map((u) => ({ ...u, seq: seq.get(u.issue_id as string) ?? 0 }))
    .sort((a, b) => a.seq - b.seq)
}

/* ------------------------------------------------------------------ */
/* Journeys                                                           */
/* ------------------------------------------------------------------ */

/**
 * Journeys, with a display cover resolved by the `journey_display` view.
 *
 * Two queries rather than one because the embeds (`universes`, `continuities`)
 * are FK joins PostgREST can only infer on the base table, while the cover
 * needs the view's COALESCE down to the first entry's art. One extra round
 * trip for the whole list, not one per journey.
 */
export async function listJourneys() {
  const [rows, covers] = await Promise.all([
    supabase
      .from('journeys')
      .select('id,slug,title,user_id,description,audience,objective,speculative_note,cover_url,universes(slug,name),continuities(slug,name)')
      .order('title'),
    supabase.from('journey_display').select('id,cover_url'),
  ])
  if (rows.error) throw rows.error
  const art = new Map((covers.data ?? []).map((r) => [r.id as string, r.cover_url as string | null]))
  return (rows.data ?? []).map((j) => ({ ...j, cover_url: j.cover_url ?? art.get(j.id as string) ?? null }))
}

export async function getJourney(slug: string) {
  // Slugs are unique per user and, separately, among the curated journeys, so
  // the same slug can be readable twice -- a copy of a curated journey keeps a
  // related name. Prefer the caller's own, and never let maybeSingle() throw
  // on two rows.
  const { data, error } = await supabase
    .from('journeys')
    .select('id,slug,title,user_id,description,audience,objective,speculative_note,cover_url,universes(slug,name),continuities(slug,name)')
    .eq('slug', slug)
    .order('user_id', { ascending: false, nullsFirst: false })
    .limit(1)
  if (error) throw error
  const j = data?.[0] ?? null
  if (!j || j.cover_url) return j

  // Resolve the display cover from the first entry's art, so the hero image is
  // there on first paint rather than appearing once the entries hydrate.
  const { data: art } = await supabase
    .from('journey_display').select('cover_url').eq('id', j.id).maybeSingle()
  return { ...j, cover_url: (art?.cover_url as string | null) ?? null }
}

export async function getCurrentVersion(journeyId: string) {
  const { data, error } = await supabase
    .from('journey_versions')
    .select('id,version,changelog,is_current,published_at')
    .eq('journey_id', journeyId).eq('is_current', true).maybeSingle()
  if (error) throw error
  return data
}

export async function getJourneyVersions(journeyId: string) {
  const { data } = await supabase
    .from('journey_versions')
    .select('id,version,changelog,is_current,published_at')
    .eq('journey_id', journeyId).order('version', { ascending: false })
  return data ?? []
}

export interface JourneyEntryRow {
  id: string; seq: number; level: JourneyLevel; optional: boolean; kind: string
  series_id: string | null; issue_id: string | null; book_id: string | null
  edition_id: string | null; story_arc_id: string | null; note: string | null
}

export async function getJourneyEntries(versionId: string) {
  const { data, error } = await supabase
    .from('journey_entries')
    .select('id,seq,level,optional,kind,series_id,issue_id,book_id,edition_id,story_arc_id,note')
    .eq('version_id', versionId).order('seq')
  if (error) throw error
  return (data ?? []) as JourneyEntryRow[]
}

export async function getJourneyPrereqs(journeyId: string) {
  const { data } = await supabase
    .from('journey_prerequisites').select('id,kind,label,series_id').eq('journey_id', journeyId)
  return data ?? []
}

/** Hydrates journey entries into displayable units in one round trip each. */
export async function hydrateEntries(entries: JourneyEntryRow[]) {
  const issueIds = entries.map((e) => e.issue_id).filter(Boolean) as string[]
  const seriesIds = entries.map((e) => e.series_id).filter(Boolean) as string[]
  // An issue entry needs its parent series too, so the label can say
  // "Darth Vader (2015) #13" -- without the volume year the 2015 and 2017 runs
  // are indistinguishable, which is exactly what a reading order must not be.
  const bookIds = entries.map((e) => e.book_id).filter(Boolean) as string[]
  const editionIds = entries.map((e) => e.edition_id).filter(Boolean) as string[]

  const [issues, series, books, editions] = await Promise.all([
    issueIds.length
      ? supabase.from('readable_units')
          .select('issue_id,series_id,series_slug,series_name,number,number_sort,title,the_date,cover_url,media')
          .in('issue_id', issueIds)
      : Promise.resolve({ data: [] as never[] }),
    Promise.resolve(null).then(async () => {
      const ids = new Set(seriesIds)
      if (issueIds.length) {
        const { data } = await supabase.from('readable_units')
          .select('series_id').in('issue_id', issueIds)
        for (const r of data ?? []) if (r.series_id) ids.add(r.series_id as string)
      }
      if (!ids.size) return { data: [] as never[] }
      return await supabase.from('series_facets')
        .select('id,slug,name,volume_year,issue_count,status,cover_url,publisher_name,description')
        .in('id', [...ids])
    }),
    bookIds.length
      ? supabase.from('books').select('id,slug,title,subtitle,first_published').in('id', bookIds)
      : Promise.resolve({ data: [] as never[] }),
    editionIds.length
      ? supabase.from('editions').select('id,slug,title,format,isbn13,cover_url,page_count,publication_date')
          .in('id', editionIds)
      : Promise.resolve({ data: [] as never[] }),
  ])
  return {
    issues: new Map((issues.data ?? []).map((r: Record<string, unknown>) => [r.issue_id as string, r])),
    series: new Map((series.data ?? []).map((r: Record<string, unknown>) => [r.id as string, r])),
    books: new Map((books.data ?? []).map((r: Record<string, unknown>) => [r.id as string, r])),
    editions: new Map((editions.data ?? []).map((r: Record<string, unknown>) => [r.id as string, r])),
  }
}

/* ------------------------------------------------------------------ */
/* User data. Everything below requires a session; RLS is owner-only. */
/* ------------------------------------------------------------------ */

export async function getProgressFor(issueIds: string[], bookIds: string[] = []) {
  const map = new Map<string, ReadingStatus>()
  if (!issueIds.length && !bookIds.length) return map
  const q = supabase.from('reading_progress').select('issue_id,book_id,status')
  const { data } = issueIds.length && bookIds.length
    ? await q.or(`issue_id.in.(${issueIds.join(',')}),book_id.in.(${bookIds.join(',')})`)
    : issueIds.length
      ? await q.in('issue_id', issueIds)
      : await q.in('book_id', bookIds)
  for (const r of data ?? []) {
    const key = (r.issue_id ?? r.book_id) as string
    if (key) map.set(key, r.status as ReadingStatus)
  }
  return map
}

/**
 * reading_progress is the single source of truth, keyed (user, issue) or
 * (user, book). Because playlists reference issues rather than copying them,
 * one upsert here updates every playlist, journey and series view at once.
 */
export async function setProgress(
  userId: string,
  target: { issueId?: string | null; bookId?: string | null },
  status: ReadingStatus,
) {
  const now = new Date().toISOString()
  const row = {
    user_id: userId,
    issue_id: target.issueId ?? null,
    book_id: target.bookId ?? null,
    status,
    completed_at: status === 'completed' ? now : null,
    started_at: status === 'reading' ? now : null,
    updated_at: now,
  }
  const conflict = target.issueId ? 'user_id,issue_id' : 'user_id,book_id'
  const { error } = await supabase
    .from('reading_progress').upsert(row, { onConflict: conflict })
  if (error) throw error
}

/** Bulk complete / bulk reset. Used by "mark all through #X" too. */
export async function setProgressBulk(
  userId: string, issueIds: string[], status: ReadingStatus,
) {
  if (!issueIds.length) return
  const now = new Date().toISOString()
  const rows = issueIds.map((id) => ({
    user_id: userId, issue_id: id, book_id: null, status,
    completed_at: status === 'completed' ? now : null,
    started_at: status === 'reading' ? now : null,
    updated_at: now,
  }))
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase
      .from('reading_progress').upsert(rows.slice(i, i + 500), { onConflict: 'user_id,issue_id' })
    if (error) throw error
  }
}

export async function clearProgress(issueIds: string[]) {
  if (!issueIds.length) return
  const { error } = await supabase.from('reading_progress').delete().in('issue_id', issueIds)
  if (error) throw error
}

/* --------------------------------- library ------------------------- */

export async function listFolders(): Promise<Folder[]> {
  const { data, error } = await supabase
    .from('folders').select('*').order('position').order('name')
  if (error) throw error
  return (data ?? []) as Folder[]
}

export interface FolderJourney {
  folder_id: string
  journey_id: string
}

export async function listFolderJourneys(folderId: string): Promise<FolderJourney[]> {
  const { data, error } = await supabase.from('folder_journeys').select('folder_id,journey_id').eq('folder_id', folderId)
  if (error) throw error
  return data ?? []
}

export async function addFolderJourney(folderId: string, journeyId: string) {
  const { error } = await supabase.from('folder_journeys').insert({ folder_id: folderId, journey_id: journeyId })
  if (error && error.code !== '23505') throw error
}

export async function removeFolderJourney(folderId: string, journeyId: string) {
  const { error } = await supabase.from('folder_journeys').delete().eq('folder_id', folderId).eq('journey_id', journeyId)
  if (error) throw error
}

export async function listPlaylists(): Promise<Playlist[]> {
  const { data, error } = await supabase
    .from('playlists').select('*').eq('archived', false)
    .order('pinned', { ascending: false }).order('position').order('updated_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as Playlist[]
}

export async function createFolder(userId: string, name: string, parentId: string | null = null) {
  const { data, error } = await supabase
    .from('folders').insert({ user_id: userId, name, parent_id: parentId }).select().single()
  if (error) throw error
  return data as Folder
}

export async function renameFolder(id: string, name: string) {
  const { error } = await supabase.from('folders').update({ name }).eq('id', id)
  if (error) throw error
}

/**
 * Deletes a folder and every folder inside it. Playlists are not deleted:
 * `playlists.folder_id` is ON DELETE SET NULL, so they return to the top
 * level. Journeys are not deleted either -- `folder_journeys` only holds the
 * link, and the journey itself keeps its entries and every reading position.
 */
export async function deleteFolder(id: string) {
  const { error } = await supabase.from('folders').delete().eq('id', id)
  if (error) throw error
}

/**
 * Re-parents a folder. Goes through the server function rather than a plain
 * update because the destination has to be checked: a folder moved inside its
 * own branch would take the whole branch off the tree, where nothing could
 * reach it again.
 */
export async function moveFolder(id: string, parentId: string | null) {
  const { error } = await supabase.rpc('move_folder', {
    p_folder_id: id, p_new_parent_id: parentId,
  })
  if (error) throw error
}

export interface FolderCounts {
  folder_id: string
  direct_folders: number
  direct_playlists: number
  direct_journeys: number
  total_playlists: number
  total_journeys: number
}

/** Contents of every one of your folders, in one round trip. */
export async function getFolderCounts(): Promise<Map<string, FolderCounts>> {
  const { data, error } = await supabase.rpc('folder_counts')
  if (error) throw error
  return new Map(((data ?? []) as FolderCounts[]).map((row) => [row.folder_id, row]))
}

export async function createPlaylist(
  userId: string, name: string, kind: PlaylistKind = 'manual',
  folderId: string | null = null, description: string | null = null,
) {
  const { data, error } = await supabase
    .from('playlists')
    .insert({ user_id: userId, name, kind, folder_id: folderId, description })
    .select().single()
  if (error) throw error
  return data as Playlist
}

export async function deletePlaylist(id: string) {
  const { error } = await supabase.from('playlists').delete().eq('id', id)
  if (error) throw error
}

export async function renamePlaylist(id: string, name: string) {
  const { error } = await supabase
    .from('playlists').update({ name, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) throw error
}

/**
 * Files a playlist into a folder, or back to the top level with null. Goes
 * through the server function because `playlists.folder_id` has a foreign key
 * to `folders` but no ownership check, and RLS cannot express one.
 */
export async function movePlaylist(id: string, folderId: string | null) {
  const { error } = await supabase.rpc('move_playlist_to_folder', {
    p_playlist_id: id, p_folder_id: folderId,
  })
  if (error) throw error
}

export async function getPlaylist(id: string) {
  const { data, error } = await supabase.from('playlists').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data as Playlist | null
}

export interface ResolvedRow {
  r_issue_id: string | null; r_book_id: string | null; r_series_id: string | null
  r_pos: number; r_source: 'manual' | 'smart'
  r_title: string | null; r_series_name: string | null
  r_number: string | null; r_number_sort: number | null
  r_cover_date: string | null; r_cover_url: string | null; r_media: string | null
}

/** Canonical reading sequence for a playlist of any kind. */
export async function resolvePlaylist(playlistId: string): Promise<ResolvedRow[]> {
  const { data, error } = await supabase.rpc('playlist_resolved', { p_playlist_id: playlistId })
  if (error) throw error
  return (data ?? []) as ResolvedRow[]
}

/**
 * playlist_entries.position is the canonical reading sequence.
 * group_series_id is display grouping ONLY — keeping them separate is what
 * lets a crossover interleave several series in exact reading order while the
 * UI still collapses the rows under each series heading.
 */
export async function addIssuesToPlaylist(
  playlistId: string,
  items: { issueId: string; seriesId: string | null }[],
  startAt?: number,
) {
  const unique = [...new Map(items.map((item) => [item.issueId, item])).values()]
  if (!unique.length) return 0
  const batches = []
  for (let offset = 0; offset < unique.length; offset += 100) {
    batches.push(unique.slice(offset, offset + 100).map((item) => item.issueId))
  }

  // The unique issue index is partial, so PostgREST cannot infer it for upsert.
  // Read existing entries and retry a conflicting insert once if another request wins.
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = new Set<string>()
    const reads = await Promise.all(batches.map((ids) => supabase
      .from('playlist_entries').select('issue_id').eq('playlist_id', playlistId).in('issue_id', ids)))
    for (const { data, error } of reads) {
      if (error) throw error
      for (const row of data ?? []) if (row.issue_id) existing.add(row.issue_id)
    }
    const pending = unique.filter((item) => !existing.has(item.issueId))
    if (!pending.length) return 0

    let base = startAt ?? 0
    if (startAt == null) {
      const { data, error } = await supabase.from('playlist_entries').select('position')
        .eq('playlist_id', playlistId).order('position', { ascending: false }).limit(1)
      if (error) throw error
      base = Number(data?.[0]?.position ?? 0)
    }

    const { error } = await supabase.from('playlist_entries').insert(pending.map((item, index) => ({
      playlist_id: playlistId,
      position: base + index + 1,
      kind: 'issue' as const,
      issue_id: item.issueId,
      group_series_id: item.seriesId,
    })))
    if (!error) {
      await supabase.from('playlists').update({ updated_at: new Date().toISOString() }).eq('id', playlistId)
      return pending.length
    }
    if (error.code !== '23505' || attempt === 1) throw error
  }
  return 0
}

export async function addSeriesToPlaylist(playlistId: string, seriesId: string) {
  const issues = await getSeriesIssues(seriesId)
  if (!issues.length) throw new Error('No issues are available to add for this series yet.')
  return addIssuesToPlaylist(playlistId, issues.map((issue) => ({ issueId: issue.issue_id as string, seriesId })))
}

export async function removePlaylistEntry(playlistId: string, issueId: string) {
  const { error } = await supabase
    .from('playlist_entries').delete().eq('playlist_id', playlistId).eq('issue_id', issueId)
  if (error) throw error
}

/* ------------------------------ smart rules ------------------------ */

export async function getSmartRules(playlistId: string) {
  const { data, error } = await supabase
    .from('smart_playlist_rules').select('*').eq('playlist_id', playlistId).maybeSingle()
  if (error) throw error
  return data
}

export async function saveSmartRules(
  playlistId: string, definition: RuleGroup, sortBy = 'publication_asc', limit: number | null = null,
) {
  const { error } = await supabase.from('smart_playlist_rules').upsert({
    playlist_id: playlistId, definition, sort_by: sortBy, result_limit: limit,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'playlist_id' })
  if (error) throw error
}

export interface SmartPreviewRow {
  r_issue_id: string | null; r_book_id: string | null; r_series_id: string | null
  r_title: string; r_series_name: string; r_number: string | null
  r_number_sort: number | null; r_cover_date: string | null
  r_cover_url: string | null; r_media: string; r_total_count: number
}

export async function previewSmart(
  definition: RuleGroup, sortBy = 'publication_asc', limit = 100, offset = 0,
) {
  const { data, error } = await supabase.rpc('smart_playlist_preview', {
    definition: definition as unknown as Record<string, unknown>,
    sort_by: sortBy, limit_n: limit, offset_n: offset,
  })
  if (error) throw error
  const rows = (data ?? []) as SmartPreviewRow[]
  return { rows, total: rows.length ? Number(rows[0].r_total_count) : 0 }
}

export async function countSmart(definition: RuleGroup): Promise<number> {
  const { data, error } = await supabase.rpc('smart_playlist_count', {
    definition: definition as unknown as Record<string, unknown>,
  })
  if (error) throw error
  return Number(data ?? 0)
}

/* ------------------------------ saved filters ---------------------- */

export async function listSavedFilters() {
  const { data } = await supabase
    .from('saved_filters').select('*').order('created_at', { ascending: false })
  return data ?? []
}

export async function saveFilter(userId: string, name: string, definition: FilterState) {
  const { data, error } = await supabase
    .from('saved_filters').insert({ user_id: userId, name, definition }).select().single()
  if (error) throw error
  return data
}

export async function deleteSavedFilter(id: string) {
  await supabase.from('saved_filters').delete().eq('id', id)
}

/* ------------------------------ journeys (user) -------------------- */

export async function listUserJourneys() {
  const { data } = await supabase
    .from('user_journeys')
    .select('journey_id,version_id,level,follow_updates,derived_playlist_id,saved_at')
  return data ?? []
}

export async function saveUserJourney(
  userId: string, journeyId: string, versionId: string, level: JourneyLevel,
) {
  const { error } = await supabase.from('user_journeys').upsert({
    user_id: userId, journey_id: journeyId, version_id: versionId, level,
  }, { onConflict: 'user_id,journey_id' })
  if (error) throw error
}

export async function removeUserJourney(journeyId: string) {
  await supabase.from('user_journeys').delete().eq('journey_id', journeyId)
}

/** Pins the reader to a newer version — never silent; always user-initiated. */
export async function adoptJourneyVersion(journeyId: string, versionId: string) {
  const { error } = await supabase
    .from('user_journeys').update({ version_id: versionId }).eq('journey_id', journeyId)
  if (error) throw error
}

/* ------------------------------ misc user -------------------------- */

export async function recordSearch(userId: string, query: string) {
  if (!query.trim()) return
  await supabase.from('recent_searches').insert({ user_id: userId, query: query.trim() })
}

export async function listRecentSearches(limit = 8) {
  const { data } = await supabase
    .from('recent_searches').select('query,searched_at')
    .order('searched_at', { ascending: false }).limit(limit)
  const seen = new Set<string>()
  return (data ?? []).filter((r) => !seen.has(r.query) && seen.add(r.query)).slice(0, limit)
}

export async function toggleFavoriteSeries(userId: string, seriesId: string, on: boolean) {
  if (on) {
    await supabase.from('favorites').insert({ user_id: userId, series_id: seriesId })
  } else {
    await supabase.from('favorites').delete().eq('series_id', seriesId)
  }
}

export async function listFavoriteSeriesIds() {
  const { data } = await supabase.from('favorites').select('series_id').not('series_id', 'is', null)
  return new Set((data ?? []).map((r) => r.series_id as string))
}

/** Recently touched issues, for Home's "Continue reading". */
export async function recentlyRead(limit = 12) {
  const { data } = await supabase
    .from('reading_progress')
    .select('issue_id,book_id,status,updated_at')
    .in('status', ['reading', 'completed'])
    .order('updated_at', { ascending: false })
    .limit(limit * 4)
  return data ?? []
}

/**
 * Rewrite a journey version's reading sequence.
 *
 * Goes through an RPC rather than per-row updates: (version_id, seq) is unique,
 * so renumbering in place collides, and a partial failure would leave a
 * half-renumbered reading order. The function parks every row at a negative seq
 * and rewrites in one transaction. SECURITY INVOKER, so RLS still decides who
 * may reorder what.
 */
export async function reorderJourneyEntries(versionId: string, orderedEntryIds: string[]) {
  const { data, error } = await supabase.rpc('reorder_journey_entries', {
    p_version_id: versionId, p_entry_ids: orderedEntryIds,
  })
  if (error) throw error
  return data as number
}

export interface NewJourneyEntry {
  kind: 'issue' | 'series' | 'book' | 'edition' | 'story_arc'
  issue_id?: string | null
  series_id?: string | null
  book_id?: string | null
  edition_id?: string | null
  story_arc_id?: string | null
  level?: JourneyLevel
  optional?: boolean
  note?: string | null
}

/**
 * Insert entries into a version's sequence.
 *
 * `afterSeq` 0 puts them at the top, null appends. Through an RPC for the same
 * reason as the reorder: inserting mid-sequence renumbers the rows after it,
 * and (version_id, seq) is unique, so it has to happen in one transaction.
 */
export async function addJourneyEntries(
  versionId: string, afterSeq: number | null, items: NewJourneyEntry[],
) {
  const { data, error } = await supabase.rpc('add_journey_entries', {
    p_version_id: versionId, p_after_seq: afterSeq, p_items: items,
  })
  if (error) throw error
  return data as number
}

/** Remove entries and close the gap, so seq stays contiguous. */
export async function removeJourneyEntries(versionId: string, entryIds: string[]) {
  const { data, error } = await supabase.rpc('remove_journey_entries', {
    p_version_id: versionId, p_entry_ids: entryIds,
  })
  if (error) throw error
  return data as number
}

/**
 * Copy a journey into one the caller owns, and return its slug.
 *
 * The curated journeys belong to no user, so RLS forbids editing them -- which
 * is right, they are editorial. Adapting one therefore means owning a copy.
 */
export async function duplicateJourney(journeyId: string, title: string | null = null) {
  const { data, error } = await supabase.rpc('duplicate_journey', {
    p_journey_id: journeyId, p_title: title,
  })
  if (error) throw error
  const row = Array.isArray(data) ? data[0] : data
  return row as { journey_id: string; journey_slug: string }
}

export interface EditableJourney {
  id: string
  slug: string
  title: string
  version_id: string | null
}

/**
 * The caller's own journeys, with the current version to write into.
 *
 * Curated journeys are excluded on purpose: RLS forbids editing them, so
 * offering them as a destination would only produce a failed write.
 */
export async function listEditableJourneys(): Promise<EditableJourney[]> {
  const { data, error } = await supabase
    .from('journeys')
    .select('id,slug,title,journey_versions(id,is_current)')
    .not('user_id', 'is', null)
    .order('title')
  if (error) throw error
  return (data ?? []).map((j) => {
    const versions = (j.journey_versions ?? []) as { id: string; is_current: boolean }[]
    return {
      id: j.id as string,
      slug: j.slug as string,
      title: j.title as string,
      version_id: versions.find((v) => v.is_current)?.id ?? null,
    }
  })
}

export interface SeriesPick {
  id: string
  slug: string
  name: string
  volume_year: number | null
  publisher_name: string | null
  issue_count: number | null
  status: string
  score: number
}

/**
 * Find series by name for a picker, server-side.
 *
 * Reuses match_series_candidates -- the same trigram matcher the paste importer
 * uses -- because it returns the volume year and publisher, and picking the
 * right volume is the whole difficulty: "Darth Vader" is two different runs.
 */
export async function findSeries(q: string, limit = 8): Promise<SeriesPick[]> {
  const { data, error } = await supabase.rpc('match_series_candidates', {
    q, year_hint: null, limit_n: limit,
  })
  if (error) throw error
  return (data ?? []) as SeriesPick[]
}

/* ------------------------------------------------------------------ */
/* Journeys inside playlists                                          */
/*                                                                    */
/* Playlist -> Journeys -> Issues. Membership is by reference:         */
/* `playlist_journeys` holds (playlist, journey, position) and nothing */
/* else, so a journey can sit in several playlists at once and still   */
/* have exactly one reading position per issue.                        */
/* ------------------------------------------------------------------ */

export interface PlaylistJourney {
  journey_id: string
  slug: string
  title: string
  description: string | null
  cover_url: string | null
  position: number
  /** The version this reader is on: their pinned one, else the current one. */
  version_id: string | null
  version: number | null
  /** Every entry, including series-level ones with no issues yet. */
  entry_count: number
  /** Distinct issues and books, which is what progress can be counted over. */
  trackable: number
  done: number
  /** The caller owns it, so it can be edited and split. */
  is_mine: boolean
}

export async function listPlaylistJourneys(playlistId: string): Promise<PlaylistJourney[]> {
  const { data, error } = await supabase.rpc('playlist_journey_progress', {
    p_playlist_id: playlistId,
  })
  if (error) throw error
  return (data ?? []) as PlaylistJourney[]
}

export interface PlaylistRollup {
  trackable: number
  done: number
  journey_count: number
  direct_count: number
}

/**
 * Aggregate progress over a playlist: its own entries plus everything its
 * journeys reach, counted once each. Summing the per-journey figures would
 * double-count an issue two journeys share.
 */
export async function getPlaylistProgress(playlistId: string): Promise<PlaylistRollup> {
  const { data, error } = await supabase.rpc('playlist_progress', { p_playlist_id: playlistId })
  if (error) throw error
  const row = (Array.isArray(data) ? data[0] : data) as PlaylistRollup | null
  return row ?? { trackable: 0, done: 0, journey_count: 0, direct_count: 0 }
}

/**
 * Put a journey in a playlist. Idempotent, and a reference rather than a copy,
 * so no reading progress moves, changes or is duplicated.
 */
export async function attachJourneyToPlaylist(playlistId: string, journeyId: string) {
  const { error } = await supabase.rpc('attach_journey_to_playlist', {
    p_playlist_id: playlistId, p_journey_id: journeyId,
  })
  if (error) throw error
}

/** Take a journey out of a playlist. The journey itself is untouched. */
export async function detachJourneyFromPlaylist(playlistId: string, journeyId: string) {
  const { error } = await supabase
    .from('playlist_journeys').delete()
    .eq('playlist_id', playlistId).eq('journey_id', journeyId)
  if (error) throw error
}

/** Rewrite the order of a playlist's journeys. Must list every one of them. */
export async function reorderPlaylistJourneys(playlistId: string, journeyIds: string[]) {
  const { data, error } = await supabase.rpc('reorder_playlist_journeys', {
    p_playlist_id: playlistId, p_journey_ids: journeyIds,
  })
  if (error) throw error
  return (data ?? 0) as number
}

/** Which of the caller's playlists hold this journey. */
export async function listJourneyPlaylists(journeyId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('playlist_journeys').select('playlist_id').eq('journey_id', journeyId)
  if (error) throw error
  return (data ?? []).map((r) => r.playlist_id as string)
}

export interface JourneySplitPart {
  title: string
  entry_ids: string[]
}

/**
 * Split one journey into several named ones.
 *
 * The entries MOVE unless keepSource is true. Reading progress is keyed on
 * (user, issue), and this only moves rows that reference issues, so an issue
 * read before the split is read after it.
 */
export async function splitJourney(
  journeyId: string, parts: JourneySplitPart[],
  playlistId: string | null = null, keepSource = false,
) {
  const { data, error } = await supabase.rpc('split_journey', {
    p_journey_id: journeyId, p_parts: parts,
    p_playlist_id: playlistId, p_keep_source: keepSource,
  })
  if (error) throw error
  return (data ?? []) as {
    journey_id: string; journey_slug: string; journey_title: string; entries: number
  }[]
}

/**
 * Delete a journey the caller owns.
 *
 * Reading progress is not affected: it lives on the issues, not on the journey
 * that pointed at them.
 */
export async function deleteJourney(journeyId: string) {
  const { error } = await supabase.from('journeys').delete().eq('id', journeyId)
  if (error) throw error
}

/** Rename a journey the caller owns. */
export async function renameJourney(journeyId: string, title: string) {
  const { error } = await supabase.from('journeys').update({ title }).eq('id', journeyId)
  if (error) throw error
}
