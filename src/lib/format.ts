import type { DatePrecision, SeriesStatus, Confidence, MediaKind, ReadingStatus } from '@/types/db'

/** Renders a date at the precision we actually verified. Never guesses. */
export function fmtDate(iso: string | null, precision: DatePrecision = 'unknown'): string {
  if (!iso || precision === 'unknown') return 'Unknown'
  const d = new Date(iso + (iso.length === 10 ? 'T00:00:00Z' : ''))
  if (Number.isNaN(d.getTime())) return 'Unknown'
  if (precision === 'year') return String(d.getUTCFullYear())
  if (precision === 'month')
    return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

export function fmtYear(iso: string | null): string {
  if (!iso) return '—'
  const y = Number(iso.slice(0, 4))
  return Number.isFinite(y) ? String(y) : '—'
}

/** "2015 – 2016", "2020 – present", "2015" or "Unknown" — only from real data. */
export function fmtRun(start: string | null, end: string | null, status: SeriesStatus): string {
  const s = start ? start.slice(0, 4) : null
  const e = end ? end.slice(0, 4) : null
  if (!s && !e) return 'Run unknown'
  if (s && !e) return status === 'ongoing' ? `${s} – present` : `${s} – ?`
  if (!s && e) return `? – ${e}`
  return s === e ? s! : `${s} – ${e}`
}

export const statusLabel: Record<SeriesStatus, string> = {
  ongoing: 'Ongoing',
  completed: 'Completed',
  limited: 'Limited series',
  cancelled: 'Cancelled',
  unknown: 'Status unknown',
}

export const mediaLabel: Record<MediaKind, string> = {
  comic: 'Comics',
  graphic_novel: 'Graphic novels',
  book: 'Books',
  audiobook: 'Audiobooks',
}

export const mediaLabelSingular: Record<MediaKind, string> = {
  comic: 'Comic',
  graphic_novel: 'Graphic novel',
  book: 'Book',
  audiobook: 'Audiobook',
}

export const readingStatusLabel: Record<ReadingStatus, string> = {
  unread: 'Unread',
  want_to_read: 'Want to read',
  reading: 'Reading',
  completed: 'Completed',
  on_hold: 'On hold',
  abandoned: 'Abandoned',
}

export const confidenceLabel: Record<Confidence, string> = {
  verified: 'Verified',
  partial: 'Partly verified',
  unknown: 'Unverified',
}

/** Series display name including the volume year, which disambiguates reboots. */
export function seriesTitle(s: { name: string; volume_year: number | null }): string {
  return s.volume_year ? `${s.name} (${s.volume_year})` : s.name
}

export function pct(done: number, total: number): number {
  if (!total) return 0
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

export function plural(n: number, one: string, many = one + 's'): string {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * Ongoing series are "caught up", not "completed". Comics and full-length books
 * are never summed into one completion figure — the caller passes one kind.
 */
export function completionLabel(done: number, total: number, status: SeriesStatus): string {
  if (!total) return 'Nothing tracked yet'
  if (done >= total) return status === 'ongoing' ? 'Caught up' : 'Completed'
  return `${done} of ${total}`
}

/** Deterministic hue from a slug, so generated covers are stable across reloads. */
export function slugHue(slug: string): number {
  let h = 0
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) % 360
  return h
}

export function initials(title: string): string {
  const words = title.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[words.length - 1][0]).toUpperCase()
}

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | undefined
  return (...a: A) => {
    if (t) clearTimeout(t)
    t = setTimeout(() => fn(...a), ms)
  }
}
