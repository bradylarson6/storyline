import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAsync, useDebounced, useLocal } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import * as db from '@/lib/db'
import { emptyFilters } from '@/types/db'
import type { FilterState, MediaKind, RuleGroup } from '@/types/db'
import {
  Button, Chip, Empty, Sheet, ErrorBox, CoverSkeleton, useToast, Tag,
} from '@/components/ui'
import { SeriesCard } from '@/components/catalog'
import { FilterBody, ActiveChips, clearedFacets } from '@/components/FilterPanel'
import type { CategoryId } from '@/components/FilterPanel'
import { FilterIcon, SearchIcon, SparkIcon, CheckIcon } from '@/components/Icons'
import { mediaLabel } from '@/lib/format'

const PAGE = 48

export default function Explore() {
  const [params, setParams] = useSearchParams()
  const { user } = useAuth()
  const toast = useToast()

  const [filters, setFilters] = useState<FilterState>(() => {
    const f = emptyFilters()
    const q = params.get('q'); if (q) f.q = q
    const creator = params.get('creator'); if (creator) f.creators = [creator]
    const character = params.get('character'); if (character) f.characters = [character]
    const universe = params.get('universe'); if (universe) f.universes = [universe]
    return f
  })
  const [sheetOpen, setSheetOpen] = useState(false)
  const [category, setCategory] = useLocal<CategoryId>('sl.filterCat', 'universe')
  const [page, setPage] = useState(0)
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [smartOpen, setSmartOpen] = useState(false)
  const [smartName, setSmartName] = useState('')

  const debounced = useDebounced(filters, 260)
  const key = JSON.stringify(debounced)

  useEffect(() => { setPage(0) }, [key])

  // Keep the URL shareable without thrashing history on every keystroke.
  useEffect(() => {
    const next = new URLSearchParams()
    if (debounced.q) next.set('q', debounced.q)
    setParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced.q])

  const names = useAsync(() => db.lookupNames(), [])
  const facets = useAsync(() => db.exploreFacets(debounced), [key])
  const results = useAsync(() => db.exploreSeries(debounced, PAGE, page * PAGE), [key, page])
  const saved = useAsync(async () => (user ? db.listSavedFilters() : []), [user?.id])

  const nameMap = names.data ?? new Map<string, string>()
  const total = facets.data?.ranges?.total ?? results.data?.total ?? 0

  const activeCount = useMemo(() => countActive(filters), [filters])

  /* --------- Popular filters: derived from the real catalog only --------- */
  const popular = useMemo(() => {
    const out: { label: string; on: boolean; apply: () => void }[] = []
    const topUni = facets.data?.universes?.[0]
    if (topUni) {
      out.push({
        label: nameMap.get(topUni.slug) ?? topUni.slug,
        on: filters.universes.includes(topUni.slug),
        apply: () => setFilters({
          ...filters,
          universes: filters.universes.includes(topUni.slug)
            ? filters.universes.filter((x) => x !== topUni.slug)
            : [...filters.universes, topUni.slug],
        }),
      })
    }
    const completed = facets.data?.statuses?.find((s) => s.slug === 'completed')
    if (completed) {
      out.push({
        label: 'Completed',
        on: filters.statuses.includes('completed'),
        apply: () => setFilters({
          ...filters,
          statuses: filters.statuses.includes('completed')
            ? filters.statuses.filter((x) => x !== 'completed')
            : [...filters.statuses, 'completed'],
        }),
      })
    }
    out.push({
      label: '30 issues or fewer',
      on: filters.issueCountMax === 30,
      apply: () => setFilters({ ...filters, issueCountMax: filters.issueCountMax === 30 ? null : 30 }),
    })
    out.push({
      label: 'Beginner friendly',
      on: filters.beginnerOnly,
      apply: () => setFilters({ ...filters, beginnerOnly: !filters.beginnerOnly }),
    })
    out.push({
      label: 'Self-contained',
      on: filters.standaloneOnly,
      apply: () => setFilters({ ...filters, standaloneOnly: !filters.standaloneOnly }),
    })
    return out
  }, [facets.data, filters, nameMap])

  async function doSaveFilter() {
    if (!user || !saveName.trim()) return
    try {
      await db.saveFilter(user.id, saveName.trim(), filters)
      setSaveOpen(false); setSaveName(''); saved.reload()
      toast.push('Filter preset saved')
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not save', 'err')
    }
  }

  /** Converts the current facet selection into a smart-playlist rule tree. */
  async function convertToSmartPlaylist() {
    if (!user || !smartName.trim()) return
    try {
      const pl = await db.createPlaylist(user.id, smartName.trim(), 'smart', null,
        'Created from an Explore filter.')
      await db.saveSmartRules(pl.id, filtersToRules(filters), 'publication_asc')
      setSmartOpen(false); setSmartName('')
      toast.push('Smart playlist created — it updates itself as the catalog grows')
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not create playlist', 'err')
    }
  }

  const filterPane = (
    <FilterBody
      filters={filters} setFilters={setFilters}
      facets={facets.data} names={nameMap}
      category={category} setCategory={setCategory}
    />
  )

  return (
    <div className="animate-rise lg:flex lg:gap-6 lg:px-8 lg:pt-6">
      {/* --------- persistent filter rail on large screens (iPad+) --------- */}
      <aside className="sticky top-6 hidden h-[calc(100dvh-6rem)] w-[340px] shrink-0 flex-col overflow-hidden rounded-2xl border border-line bg-elev lg:flex xl:w-[380px]">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <p className="text-[14px] font-bold">Filters</p>
          {activeCount > 0 ? (
            <button
              type="button"
              onClick={() => setFilters({ ...filters, ...clearedFacets() })}
              className="focusable text-[12.5px] font-semibold text-ink-3 hover:text-ink"
            >
              Reset
            </button>
          ) : null}
        </div>
        {filterPane}
        <div className="border-t border-line p-3">
          <Button
            variant="primary" className="w-full" size="lg"
            onClick={() => { /* already live */ }}
          >
            {results.loading ? 'Searching…' : `${total.toLocaleString()} ${total === 1 ? 'result' : 'results'}`}
          </Button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* ----------------------------- header ---------------------------- */}
        <header className="px-4 pt-5 md:px-6 lg:px-0 lg:pt-0">
          <h1 className="text-[26px] font-extrabold tracking-tight">Explore</h1>

          <div className="relative mt-3">
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-3" />
            <input
              value={filters.q}
              onChange={(e) => setFilters({ ...filters, q: e.target.value })}
              placeholder="Search comics, books, characters…"
              className="focusable h-12 w-full rounded-full border border-line-hi bg-surface pl-11 pr-4 text-[15px] text-ink placeholder:text-ink-3"
            />
          </div>

          {/* media chips */}
          {(facets.data?.media?.length ?? 0) > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {facets.data!.media.map((m) => (
                <Chip
                  key={m.slug}
                  active={filters.media.includes(m.slug as MediaKind)}
                  onClick={() => setFilters({
                    ...filters,
                    media: filters.media.includes(m.slug as MediaKind)
                      ? filters.media.filter((x) => x !== m.slug)
                      : [...filters.media, m.slug as MediaKind],
                  })}
                >
                  {mediaLabel[m.slug as MediaKind] ?? m.slug}
                </Chip>
              ))}
            </div>
          ) : null}

          {/* popular filters */}
          <div className="mt-3">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-3">Popular filters</p>
            <div className="flex flex-wrap gap-2">
              {popular.map((p) => (
                <Chip key={p.label} active={p.on} onClick={p.apply}>
                  {p.on ? <CheckIcon className="h-3.5 w-3.5" /> : null}
                  {p.label}
                </Chip>
              ))}
            </div>
          </div>

          {/* saved presets */}
          {saved.data && saved.data.length > 0 ? (
            <div className="mt-3">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-3">Your presets</p>
              <div className="flex flex-wrap gap-2">
                {saved.data.map((s) => (
                  <Chip
                    key={s.id}
                    onClick={() => setFilters(s.definition as FilterState)}
                    onRemove={async () => { await db.deleteSavedFilter(s.id); saved.reload() }}
                  >
                    {s.name}
                  </Chip>
                ))}
              </div>
            </div>
          ) : null}

          {/* active chips */}
          {activeCount > 0 ? (
            <div className="mt-3">
              <ActiveChips filters={filters} setFilters={setFilters} names={nameMap} />
            </div>
          ) : null}

          {/* toolbar */}
          <div className="mt-4 flex items-center gap-2">
            <Button
              size="sm" onClick={() => setSheetOpen(true)} className="lg:hidden"
            >
              <FilterIcon className="h-4 w-4" />
              Filters{activeCount ? ` · ${activeCount}` : ''}
            </Button>
            <select
              value={filters.sort}
              onChange={(e) => setFilters({ ...filters, sort: e.target.value as FilterState['sort'] })}
              aria-label="Sort results"
              className="focusable h-8 rounded-lg border border-line-hi bg-surface px-2 text-[12.5px] font-semibold text-ink-2"
            >
              <option value="relevance">Most issues</option>
              <option value="title_asc">Title A–Z</option>
              <option value="year_desc">Newest first</option>
              <option value="year_asc">Oldest first</option>
              <option value="starters">Good places to start</option>
              <option value="established">Long-running</option>
              <option value="issues_desc">Longest run</option>
              <option value="issues_asc">Shortest run</option>
            </select>
            <span className="ml-auto text-[12.5px] tnum text-ink-3">
              {results.loading ? 'Searching…' : `${total.toLocaleString()} ${total === 1 ? 'result' : 'results'}`}
            </span>
          </div>

          {user && activeCount > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" onClick={() => setSaveOpen(true)}>Save preset</Button>
              <Button size="sm" variant="ghost" onClick={() => setSmartOpen(true)}>
                <SparkIcon className="h-4 w-4" /> Make smart playlist
              </Button>
            </div>
          ) : null}
        </header>

        {/* ----------------------------- results ---------------------------- */}
        <div className="px-4 pb-10 pt-5 md:px-6 lg:px-0">
          {results.error ? (
            <ErrorBox error={results.error} retry={results.reload} />
          ) : results.loading && !results.data ? (
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-4 xl:grid-cols-6">
              {Array.from({ length: 12 }).map((_, i) => <CoverSkeleton key={i} />)}
            </div>
          ) : (results.data?.rows.length ?? 0) === 0 ? (
            <Empty
              title="Nothing matches"
              body={
                activeCount > 0
                  ? 'Try removing a filter — exclusions in particular can empty a result set fast.'
                  : 'The catalog has no series loaded yet.'
              }
              action={activeCount > 0
                ? <Button onClick={() => setFilters({ ...filters, ...clearedFacets() })}>Reset filters</Button>
                : undefined}
            />
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-4 xl:grid-cols-6 2xl:grid-cols-7">
                {results.data!.rows.map((s) => (
                  <SeriesCard key={s.id} s={s} />
                ))}
              </div>
              {total > PAGE ? (
                <div className="mt-8 flex items-center justify-center gap-3">
                  <Button size="sm" disabled={page === 0} onClick={() => { setPage(page - 1); window.scrollTo({ top: 0 }) }}>
                    Previous
                  </Button>
                  <span className="text-[12.5px] tnum text-ink-3">
                    Page {page + 1} of {Math.max(1, Math.ceil(total / PAGE))}
                  </span>
                  <Button
                    size="sm"
                    disabled={(page + 1) * PAGE >= total}
                    onClick={() => { setPage(page + 1); window.scrollTo({ top: 0 }) }}
                  >
                    Next
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/* ------------------------ filter sheet (phone) --------------------- */}
      <Sheet
        open={sheetOpen} onClose={() => setSheetOpen(false)} wide
        title={
          <span className="flex w-full items-center justify-between gap-3">
            <span>Filters</span>
            {activeCount > 0 ? (
              <button
                type="button"
                onClick={() => setFilters({ ...filters, ...clearedFacets() })}
                className="focusable text-[12.5px] font-semibold text-ink-3 hover:text-ink"
              >
                Reset
              </button>
            ) : null}
          </span>
        }
        footer={
          <Button variant="primary" size="lg" className="w-full" onClick={() => setSheetOpen(false)}>
            Show {total.toLocaleString()} {total === 1 ? 'result' : 'results'}
          </Button>
        }
      >
        <div className="-mx-4 -my-4 flex h-[62vh] flex-col">{filterPane}</div>
      </Sheet>

      {/* ------------------------- save preset sheet ----------------------- */}
      <Sheet
        open={saveOpen} onClose={() => setSaveOpen(false)} title="Save this filter"
        footer={
          <>
            <Button onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={doSaveFilter} disabled={!saveName.trim()}>Save</Button>
          </>
        }
      >
        <input
          value={saveName} onChange={(e) => setSaveName(e.target.value)} autoFocus
          placeholder="e.g. Short Star Wars runs"
          className="focusable h-11 w-full rounded-xl border border-line-hi bg-surface px-3 text-[15px] text-ink placeholder:text-ink-3"
        />
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">
          Presets store the filter itself, not its results, so they stay correct as
          the catalog grows.
        </p>
      </Sheet>

      {/* ---------------------- convert to smart playlist ------------------ */}
      <Sheet
        open={smartOpen} onClose={() => setSmartOpen(false)} title="New smart playlist"
        footer={
          <>
            <Button onClick={() => setSmartOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={convertToSmartPlaylist} disabled={!smartName.trim()}>
              Create
            </Button>
          </>
        }
      >
        <input
          value={smartName} onChange={(e) => setSmartName(e.target.value)} autoFocus
          placeholder="e.g. Everything with Doctor Doom"
          className="focusable h-11 w-full rounded-xl border border-line-hi bg-surface px-3 text-[15px] text-ink placeholder:text-ink-3"
        />
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">
          The playlist stores these filters as rules and re-runs them against the
          database every time you open it. Everything is a plain SQL query — no
          external service is involved.
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Tag>{activeCount} rule{activeCount === 1 ? '' : 's'}</Tag>
        </div>
      </Sheet>
    </div>
  )
}

function countActive(f: FilterState) {
  return (
    f.universes.length + f.continuities.length + f.publishers.length + f.genres.length +
    f.themes.length + f.characters.length + f.creators.length + f.media.length +
    f.statuses.length + f.excludeUniverses.length + f.excludeCharacters.length +
    f.excludeCreators.length + f.excludeGenres.length +
    (f.beginnerOnly ? 1 : 0) + (f.standaloneOnly ? 1 : 0) + (f.essentialOnly ? 1 : 0) +
    (f.hideUnknownDates ? 1 : 0) +
    (f.yearMin != null || f.yearMax != null ? 1 : 0) +
    (f.issueCountMin != null || f.issueCountMax != null ? 1 : 0)
  )
}

/** Explore facets -> smart-playlist rule tree. Same semantics, issue-level. */
export function filtersToRules(f: FilterState): RuleGroup {
  const rules: RuleGroup['rules'] = []
  const add = (field: string, values: string[], op: 'in' | 'not_in' = 'in') => {
    if (values.length) rules.push({ field: field as never, op, values })
  }
  add('universe', f.universes); add('continuity', f.continuities)
  add('publisher', f.publishers); add('genre', f.genres); add('theme', f.themes)
  add('character', f.characters); add('creator', f.creators)
  add('media', f.media); add('status', f.statuses)
  add('universe', f.excludeUniverses, 'not_in')
  add('character', f.excludeCharacters, 'not_in')
  add('creator', f.excludeCreators, 'not_in')
  add('genre', f.excludeGenres, 'not_in')
  if (f.beginnerOnly) rules.push({ field: 'beginner_friendly', op: 'is_true' })
  if (f.standaloneOnly) rules.push({ field: 'standalone', op: 'is_true' })
  if (f.essentialOnly) rules.push({ field: 'is_essential', op: 'is_true' })
  if (f.yearMin != null || f.yearMax != null) {
    rules.push({ field: 'cover_year', op: 'between', min: f.yearMin, max: f.yearMax })
  }
  if (f.q.trim()) rules.push({ field: 'title', op: 'contains', value: f.q.trim() })
  return { match: 'all', rules }
}
