import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAsync, useLocal } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import * as db from '@/lib/db'
import curatedCatalog from '../../data/catalog/journeys.json'
import { Cover, Empty, ErrorBox } from '@/components/ui'
import { RouteIcon, PlusIcon, SearchIcon, FolderIcon, ChevronIcon, GridIcon, ListIcon } from '@/components/Icons'

type Journey = Awaited<ReturnType<typeof db.listJourneys>>[number]
type View = 'grid' | 'list'
type Facet = { slug: string; name: string }

function facet(value: Facet | Facet[] | null): Facet | undefined {
  return Array.isArray(value) ? value[0] : value ?? undefined
}

const curatedMetadata = new Map(curatedCatalog.map((entry) => [entry.slug, entry]))
const facetLabels: Record<string, string> = {
  marvel: 'Marvel', 'star-wars': 'Star Wars', canon: 'Canon', legends: 'Legends', main: 'Main continuity',
}

function journeyFacet(journey: Journey, key: 'universes' | 'continuities') {
  const live = facet(journey[key])
  if (live || journey.user_id) return live
  const curated = curatedMetadata.get(journey.slug)
  const slug = key === 'universes' ? curated?.universe : curated?.continuity
  return slug && facetLabels[slug] ? { slug, name: facetLabels[slug] } : undefined
}

function JourneyResults({ items, view, savedIds }: { items: Journey[]; view: View; savedIds: Set<string> }) {
  return (
    <ul className={view === 'grid' ? 'grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4' : 'divide-y divide-line border-y border-line'}>
      {items.map((journey) => (
        <li key={journey.id} className="min-w-0">
          <Link to={`/journeys/${journey.slug}`} className={view === 'grid'
            ? 'focusable block h-full overflow-hidden rounded-xl border border-line bg-elev hover:border-line-hi'
            : 'focusable flex min-h-16 items-center gap-3 rounded-md px-2 py-2 hover:bg-surface'}>
            <Cover src={journey.cover_url} title={journey.title} slug={journey.slug} shape={view === 'grid' ? 'wide' : 'poster'}
              className={view === 'grid' ? 'journey-card-crop !rounded-none' : 'w-9 shrink-0 !rounded-sm'} />
            <div className={view === 'grid' ? 'border-t border-line p-3' : 'min-w-0 flex-1'}>
              <p className="text-sm font-bold leading-tight text-ink">{journey.title}</p>
              <p className="mt-1 text-xs text-ink-2">
                {[journeyFacet(journey, 'universes')?.name, journeyFacet(journey, 'continuities')?.name, savedIds.has(journey.id) ? 'Saved' : null].filter(Boolean).join(' · ')}
              </p>
              {view === 'grid' && journey.description ? <p className="mt-1 line-clamp-2 text-xs text-ink-2">{journey.description}</p> : null}
            </div>
            {view === 'list' ? <ChevronIcon className="h-4 w-4 shrink-0 text-ink-3" /> : null}
          </Link>
        </li>
      ))}
    </ul>
  )
}

export default function Journeys() {
  const { user } = useAuth()
  const [tab, setTab] = useState<'mine' | 'curated'>('mine')
  const [query, setQuery] = useState('')
  const [viewPreference, setView] = useLocal<View | null>('sl.journeysView', null)
  const [universe, setUniverse] = useState('')
  const [continuity, setContinuity] = useState('')
  const activeTab = user ? tab : 'curated'
  const journeys = useAsync(() => db.listJourneys(), [user?.id])
  const mine = useAsync(async () => (user ? db.listUserJourneys() : []), [user?.id])
  const savedIds = new Set((mine.data ?? []).map((m) => m.journey_id))

  const view = viewPreference ?? (activeTab === 'mine' ? 'list' : 'grid')
  const all = journeys.data ?? []
  const search = query.trim().toLowerCase()
  const collection = all.filter((journey) => activeTab === 'curated'
    ? !journey.user_id
    : journey.user_id === user?.id || savedIds.has(journey.id))
  const facets = (key: 'universes' | 'continuities') =>
    [...new Map(collection.flatMap((journey) => {
      const entry = journeyFacet(journey, key)
      return entry ? [[entry.slug, entry.name] as const] : []
    })).entries()].sort((a, b) => a[1].localeCompare(b[1]))
  const matches = collection.filter((journey) =>
    (!universe || journeyFacet(journey, 'universes')?.slug === universe)
    && (!continuity || journeyFacet(journey, 'continuities')?.slug === continuity)
    && [journey.title, journey.description].some((value) => value?.toLowerCase().includes(search)),
  )
  const created = matches.filter((journey) => journey.user_id === user?.id)
  const saved = matches.filter((journey) => journey.user_id !== user?.id)
  const filtered = Boolean(search || universe || continuity)
  const clear = () => { setQuery(''); setUniverse(''); setContinuity('') }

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
              <button type="button" key={value} aria-pressed={activeTab === value} onClick={() => { setTab(value); setUniverse(''); setContinuity('') }}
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

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {([{ label: 'Universe', value: universe, change: setUniverse, options: facets('universes') },
          { label: 'Continuity', value: continuity, change: setContinuity, options: facets('continuities') }]).map(({ label, value, change, options }) => (
          <select key={label} aria-label={label} value={value} onChange={(event) => change(event.target.value)}
            className="focusable min-h-10 max-w-full rounded-lg border border-line-hi bg-surface px-2 text-sm text-ink">
            <option value="">All {label === 'Universe' ? 'universes' : 'continuities'}</option>
            {options.map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
          </select>
        ))}
        {filtered ? <button type="button" onClick={clear} className="focusable min-h-10 px-2 text-sm text-ink-2 hover:text-ink">Clear filters</button> : null}
        <div role="group" aria-label="Journey layout" className="ml-auto inline-flex rounded-lg border border-line-hi p-0.5">
          {([{ label: 'List', value: 'list', Icon: ListIcon }, { label: 'Grid', value: 'grid', Icon: GridIcon }] as const).map(({ label, value, Icon }) => (
            <button key={value} type="button" aria-label={label} title={label} aria-pressed={view === value} onClick={() => setView(value)}
              className="focusable grid h-10 w-10 place-items-center rounded-md text-ink-2 aria-pressed:bg-surface-hi aria-pressed:text-ink">
              <Icon className="h-[18px] w-[18px]" />
            </button>
          ))}
        </div>
      </div>

      {!journeys.loading && !journeys.error ? <p role="status" className="mt-3 text-xs text-ink-3">{matches.length} {matches.length === 1 ? 'journey' : 'journeys'}</p> : null}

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
                <JourneyResults items={items} view={view} savedIds={savedIds} />
              </section>
            ) : null,
          )}
          {!created.length && !saved.length && !mine.error ? (
            mine.loading ? <p role="status" className="text-sm text-ink-2">Loading saved journeys…</p> : (
              <Empty icon={<RouteIcon className="h-7 w-7" />}
                title={filtered ? 'No matching journeys' : 'No journeys saved or created yet'}
                body={filtered ? 'Try a different search or clear your filters.' : 'Start a curated journey or create a reading order of your own.'} />
            )
          ) : null}
        </div>
      ) : matches.length === 0 ? (
        <Empty icon={<RouteIcon className="h-7 w-7" />}
          title={filtered ? 'No matching journeys' : 'No curated journeys yet'}
          body={filtered ? 'Try a different search or clear your filters.' : 'Curated reading orders will appear here when available.'} />
      ) : (
        <div className="mt-3 pb-10"><JourneyResults items={matches} view={view} savedIds={savedIds} /></div>
      )}
    </div>
  )
}
