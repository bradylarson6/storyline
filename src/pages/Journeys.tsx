import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import * as db from '@/lib/db'
import { Cover, Empty, ErrorBox, Tag } from '@/components/ui'
import { RouteIcon, PlusIcon, SearchIcon, FolderIcon, ChevronIcon } from '@/components/Icons'

export default function Journeys() {
  const { user } = useAuth()
  const [tab, setTab] = useState<'mine' | 'curated'>('mine')
  const [query, setQuery] = useState('')
  const activeTab = user ? tab : 'curated'
  const journeys = useAsync(() => db.listJourneys(), [user?.id])
  const mine = useAsync(async () => (user ? db.listUserJourneys() : []), [user?.id])
  const savedIds = new Set((mine.data ?? []).map((m) => m.journey_id))

  const all = journeys.data ?? []
  const search = query.trim().toLowerCase()
  const matches = (journey: (typeof all)[number]) =>
    [journey.title, journey.description].some((value) => value?.toLowerCase().includes(search))
  const curated = all.filter((journey) => !journey.user_id && matches(journey))
  const created = all.filter((journey) => journey.user_id && journey.user_id === user?.id && matches(journey))
  const saved = all.filter((journey) => journey.user_id !== user?.id && savedIds.has(journey.id) && matches(journey))

  return (
    <div className="animate-rise px-4 pt-5 md:px-6 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-extrabold tracking-tight">Journeys</h1>
          <p className="mt-1.5 max-w-xl text-[13.5px] leading-relaxed text-ink-3">
            Follow a curated reading order or build one of your own.
          </p>
        </div>
        <Link
          to="/import"
          className="focusable inline-flex h-10 shrink-0 select-none items-center justify-center gap-2 rounded-xl border border-line-hi bg-surface px-4 text-[13.5px] font-semibold text-ink transition-all duration-150 hover:bg-surface-hi"
        >
          <PlusIcon className="h-4 w-4" /> Create reading order
        </Link>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {user ? (
          <div role="group" aria-label="Journey collection" className="inline-flex rounded-lg border border-line-hi bg-elev p-0.5">
            {(['mine', 'curated'] as const).map((value) => (
              <button type="button" key={value} aria-pressed={activeTab === value} onClick={() => setTab(value)}
                className="focusable min-h-10 rounded-md px-3 text-sm font-semibold text-ink-2 aria-pressed:bg-surface-hi aria-pressed:text-ink">
                {value === 'mine' ? 'My journeys' : 'Curated'}
              </button>
            ))}
          </div>
        ) : null}
        <label className="relative min-w-0 flex-1 sm:max-w-xs">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input type="search" aria-label="Search journeys" placeholder="Search journeys" value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="focusable min-h-11 w-full rounded-lg border border-line-hi bg-surface pl-9 pr-3 text-sm" />
        </label>
        {user || import.meta.env.DEV ? (
          <Link to={user ? '/library' : '/library-preview'} className="focusable inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-ink-2 hover:text-ink">
            <FolderIcon className="h-4 w-4" /> Library folders
          </Link>
        ) : null}
      </div>

      {journeys.error ? (
        <ErrorBox error={journeys.error} retry={journeys.reload} />
      ) : journeys.loading ? (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="skeleton h-40 rounded-2xl" />
          ))}
        </div>
      ) : activeTab === 'mine' ? (
        <div className="mt-6 space-y-6 pb-10">
          {mine.error ? <ErrorBox error={mine.error} retry={mine.reload} /> : null}
          {([{ title: 'Created by you', items: created }, { title: 'Saved journeys', items: saved }]).map(({ title, items }) =>
            items.length ? (
              <section key={title}>
                <h2 className="mb-2 text-sm font-bold text-ink">{title}</h2>
                <ul className="divide-y divide-line border-y border-line">
                  {items.map((journey) => (
                    <li key={journey.id}>
                      <Link to={`/journeys/${journey.slug}`} className="focusable flex min-h-16 items-center gap-3 rounded-md px-2 py-2 hover:bg-surface">
                        <Cover src={journey.cover_url} title={journey.title} slug={journey.slug} className="w-8 shrink-0 !rounded-sm" />
                        <span className="min-w-0 flex-1 text-sm font-semibold">{journey.title}</span>
                        <ChevronIcon className="h-4 w-4 shrink-0 text-ink-3" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null,
          )}
          {!created.length && !saved.length && !mine.error ? (
            mine.loading ? <p role="status" className="text-sm text-ink-2">Loading saved journeys…</p> : (
              <Empty icon={<RouteIcon className="h-7 w-7" />}
                title={search ? 'No matching journeys' : 'No journeys saved or created yet'}
                body={search ? 'Try a different title.' : 'Start a curated journey or create a reading order of your own.'} />
            )
          ) : null}
        </div>
      ) : curated.length === 0 ? (
        <Empty icon={<RouteIcon className="h-7 w-7" />}
          title={search ? 'No matching journeys' : 'No curated journeys yet'}
          body={search ? 'Try a different title.' : 'Curated reading orders will appear here when available.'} />
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 pb-10 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {curated.map((j) => (
            <Link
              key={j.id} to={`/journeys/${j.slug}`}
              className="focusable group relative block overflow-hidden rounded-2xl border border-line"
            >
              <div className="relative h-48">
                <Cover
                  src={j.cover_url} title={j.title} slug={j.slug} shape="wide"
                  className="journey-artwork journey-card-crop !absolute !inset-0 !h-full !w-full !rounded-none"
                />
              </div>
              <div className="border-t border-line bg-elev p-3.5">
                <div className="mb-1.5 flex flex-wrap gap-1.5">
                  {savedIds.has(j.id) ? <Tag className="!text-accent">Saved</Tag> : null}
                  {(j.universes as unknown as { name: string } | null)?.name
                    ? <Tag>{(j.universes as unknown as { name: string }).name}</Tag> : null}
                  {(j.continuities as unknown as { name: string } | null)?.name
                    ? <Tag>{(j.continuities as unknown as { name: string }).name}</Tag> : null}
                </div>
                <h2 className="text-[16px] font-bold leading-tight text-ink">{j.title}</h2>
                {j.description ? (
                  <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-ink-2">
                    {j.description}
                  </p>
                ) : null}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
