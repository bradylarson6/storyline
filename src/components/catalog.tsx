import { Link } from 'react-router-dom'
import { Cover, ProgressBar, Tag } from './ui'
import { fmtRun, seriesTitle, statusLabel, plural } from '@/lib/format'
import type { SeriesStatus } from '@/types/db'

export interface SeriesCardData {
  id: string
  slug: string
  name: string
  volume_year: number | null
  issue_count: number | null
  status?: string | null
  publisher_name?: string | null
  universe_name?: string | null
  cover_url?: string | null
  start_date?: string | null
  end_date?: string | null
}

/** 2:3 poster card. Used in rails and in the Explore grid. */
export function SeriesCard({
  s, progress, className = '', eager,
}: { s: SeriesCardData; progress?: number | null; className?: string; eager?: boolean }) {
  return (
    <Link
      to={`/series/${s.slug}`}
      className={`focusable group block ${className}`}
    >
      <div className="relative">
        <Cover
          src={s.cover_url ?? null}
          title={seriesTitle(s)}
          slug={s.slug}
          eager={eager}
          className="transition-transform duration-300 ease-out group-hover:scale-[1.02]"
        />
        {progress != null && progress > 0 ? (
          <div className="absolute inset-x-1.5 bottom-1.5">
            <ProgressBar value={progress} />
          </div>
        ) : null}
      </div>
      <p className="mt-2 line-clamp-2 text-[13px] font-semibold leading-tight text-ink">{s.name}</p>
      <p className="mt-0.5 truncate text-[11.5px] text-ink-3">
        {s.volume_year ? s.volume_year : 'Year unknown'}
        {s.issue_count ? ` · ${plural(s.issue_count, 'issue')}` : ''}
      </p>
    </Link>
  )
}

/** Wide 16:9 card used for journeys. */
export function JourneyCard({
  slug, title, subtitle, coverUrl, progress, className = '',
}: {
  slug: string; title: string; subtitle?: string | null
  coverUrl?: string | null; progress?: number | null; className?: string
}) {
  return (
    <Link to={`/journeys/${slug}`} className={`focusable group block ${className}`}>
      <div className="relative overflow-hidden rounded-xl">
        <Cover
          src={coverUrl ?? null} title={title} slug={slug} shape="wide"
          className="transition-transform duration-300 ease-out group-hover:scale-[1.02]"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-3">
          <p className="line-clamp-2 text-[14px] font-bold leading-tight text-white">{title}</p>
          {subtitle ? <p className="mt-0.5 truncate text-[11.5px] text-white/65">{subtitle}</p> : null}
          {progress != null && progress > 0 ? (
            <div className="mt-2"><ProgressBar value={progress} /></div>
          ) : null}
        </div>
      </div>
    </Link>
  )
}

/**
 * Horizontal rail on phones; a grid once there is room. iPad gets the grid,
 * which reads far better than a long scroll on a wide canvas.
 */
export function Rail({
  children, asGridFrom = 'md',
}: { children: React.ReactNode; asGridFrom?: 'md' | 'lg' }) {
  const gridCls = asGridFrom === 'md'
    ? 'md:grid md:grid-cols-5 md:gap-4 md:overflow-visible lg:grid-cols-6 xl:grid-cols-8'
    : 'lg:grid lg:grid-cols-6 lg:gap-4 lg:overflow-visible xl:grid-cols-8'
  return (
    <div className={`rail rail-mask px-4 md:rail-mask-none md:px-6 lg:px-8 ${gridCls}`}>
      {children}
    </div>
  )
}

export function SeriesMeta({
  status, start, end, issueCount, publisher,
}: {
  status?: string | null; start?: string | null; end?: string | null
  issueCount?: number | null; publisher?: string | null
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {publisher ? <Tag>{publisher}</Tag> : null}
      <Tag>{fmtRun(start ?? null, end ?? null, (status ?? 'unknown') as SeriesStatus)}</Tag>
      <Tag>{issueCount != null ? plural(issueCount, 'issue') : 'Issue count unknown'}</Tag>
      <Tag>{statusLabel[(status ?? 'unknown') as SeriesStatus]}</Tag>
    </div>
  )
}
