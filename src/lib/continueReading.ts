import { supabase } from './supabase'

type Issue = {
  issue_id: string
  number: string | null
  issue_title: string | null
  cover_url: string | null
}

type ReadingEvent = {
  issue_id: string | null
  status: string
  updated_at: string
}

export function selectResumeIssue(issues: Issue[], progress: ReadingEvent[]) {
  const issueById = new Map(issues.map((issue) => [issue.issue_id, issue]))
  const finished = new Set<string>()
  let current: ReadingEvent | undefined

  for (const event of progress) {
    if (!event.issue_id || !issueById.has(event.issue_id)) continue
    if (event.status === 'completed') finished.add(event.issue_id)
    if (event.status === 'reading' && (!current || event.updated_at > current.updated_at)) current = event
  }
  const resume = current?.issue_id ? issueById.get(current.issue_id) : undefined
  return {
    issue: resume ?? issues.find((issue) => !finished.has(issue.issue_id)),
    inProgress: Boolean(resume),
    done: finished.size,
  }
}

async function readSeriesIssues(seriesId: string) {
  const pageSize = 500
  const issues: Issue[] = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('readable_units')
      .select('issue_id,number,issue_title,cover_url')
      .eq('series_id', seriesId).not('issue_id', 'is', null)
      .order('number_sort', { ascending: true, nullsFirst: false })
      .order('issue_id')
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    issues.push(...(data ?? []))
    if ((data?.length ?? 0) < pageSize) return issues
  }
}

async function readSeriesProgress(userId: string, issues: Issue[]) {
  const batchSize = 100
  const requests = []
  for (let offset = 0; offset < issues.length; offset += batchSize) {
    requests.push(supabase.from('reading_progress').select('issue_id,status,updated_at')
      .eq('user_id', userId).in('status', ['completed', 'reading'])
      .in('issue_id', issues.slice(offset, offset + batchSize).map((issue) => issue.issue_id)))
  }
  return (await Promise.all(requests)).flatMap(({ data, error }) => {
    if (error) throw error
    return data ?? []
  })
}

export async function loadContinueReading(userId: string) {
  const { data: recent, error } = await supabase.from('reading_progress').select('issue_id')
    .eq('user_id', userId).not('issue_id', 'is', null).in('status', ['reading', 'completed'])
    .order('updated_at', { ascending: false }).limit(64)
  if (error) throw error
  const ids = (recent ?? []).flatMap(({ issue_id }) => issue_id ? [issue_id] : [])
  if (!ids.length) return []

  const { data: units, error: unitsError } = await supabase.from('readable_units')
    .select('issue_id,series_id,series_slug,series_name,cover_url').in('issue_id', ids)
  if (unitsError) throw unitsError
  const unitById = new Map((units ?? []).map((unit) => [unit.issue_id, unit]))
  const seen = new Set<string>()
  const series = ids.flatMap((id) => {
    const unit = unitById.get(id)
    if (!unit?.series_id || seen.has(unit.series_id)) return []
    seen.add(unit.series_id)
    return [{ ...unit, series_id: unit.series_id }]
  }).slice(0, 6)
  if (!series.length) return []

  const { data: catalogSeries, error: seriesError } = await supabase.from('series_facets')
    .select('id,issue_count,cover_url').in('id', series.map((unit) => unit.series_id))
  if (seriesError) throw seriesError
  const details = new Map((catalogSeries ?? []).map((row) => [row.id, row]))

  const items = await Promise.all(series.map(async (unit) => {
    const issues = await readSeriesIssues(unit.series_id)
    const progress = await readSeriesProgress(userId, issues)
    const { issue, inProgress, done } = selectResumeIssue(issues, progress)
    if (!issue) return null
    const detail = details.get(unit.series_id)
    return {
      issueId: issue.issue_id,
      seriesSlug: unit.series_slug,
      seriesName: unit.series_name ?? 'Unknown series',
      number: issue.number,
      issueTitle: issue.issue_title,
      coverUrl: issue.cover_url ?? detail?.cover_url ?? unit.cover_url,
      inProgress,
      done,
      total: Math.max(issues.length, detail?.issue_count ?? 0),
    }
  }))
  return items.filter((item) => item !== null)
}
