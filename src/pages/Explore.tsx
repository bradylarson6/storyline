import { PageBack } from '@/components/PageBack'
import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAsync, useDebounced, useLocal } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import * as db from '@/lib/db'
import { emptyFilters } from '@/types/db'
import type { FilterState, RuleGroup } from '@/types/db'
import {
  Button, Chip, Empty, Sheet, ErrorBox, CoverSkeleton, useToast, Tag,
} from '@/components/ui'
import { SeriesCard } from '@/components/catalog'
import { FilterBody, ActiveChips, clearedFacets } from '@/components/FilterPanel'
import type { CategoryId } from '@/components/FilterPanel'
import { FilterIcon, SearchIcon, SparkIcon, CheckIcon } from '@/components/Icons'

const PAGE = 48

export default function Explore() {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const [setup] = useState(() => location.state?.playlistSetup as { name: string; kind: 'smart' | 'hybrid'; folderId: string | null; playlistId?: string } | undefined)
  const setupLabel = setup?.kind === 'hybrid' ? 'hybrid playlist' : 'smart playlist'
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
  const [sheetOpen, setSheetOpen] = useState(Boolean(setup))
  const [category, setCategory] = useLocal<CategoryId>('sl.filterCat', 'publication')
  const [page, setPage] = useState(0)
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [smartOpen, setSmartOpen] = useState(false)
  const [smartName, setSmartName] = useState(setup?.name ?? '')
  const [savingSmart, setSavingSmart] = useState(false)

  const debounced = useDebounced(filters, 260)
  const key = JSON.stringify(debounced)

  useEffect(() => { setPage(0) }, [key])

  // Keep the URL shareable without thrashing history on every keystroke.
  useEffect(() => {
    const next = new URLSearchParams()
    if (debounced.q) next.set('q', debounced.q)
    setParams(next, { replace: true, state: location.state })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced.q])

  const names = useAsync(() => db.lookupNames(), [])
  const facets = useAsync(() => db.exploreFacets({ ...debounced, media: ['comic'] }), [key])
  const results = useAsync(() => db.exploreSeries({ ...debounced, media: ['comic'] }, PAGE, page * PAGE), [key, page])
  const saved = useAsync(async () => (user ? db.listSavedFilters() : []), [user?.id])

  const comicPresets = (saved.data ?? []).filter(({ definition }) => {
    const media = (definition as FilterState).media
    return !media?.length || media.includes('comic')
  })

  const baseNames = names.data ?? new Map<string, string>()

  /* Creator and character slugs on screen may sit outside `lookupNames`'
     4,000-row window, in which case the chip would read "jason-aaron". Resolve
     just those. */
  const unresolved = useMemo(() => {
    const want = new Set<string>([
      ...debounced.creators, ...debounced.excludeCreators,
      ...debounced.characters, ...debounced.excludeCharacters,
      ...(facets.data?.creators ?? []).map((v) => v.slug),
      ...(facets.data?.characters ?? []).map((v) => v.slug),
    ])
    return [...want].filter((s) => !baseNames.has(s)).sort()
  }, [debounced, facets.data, baseNames])

  const extraNames = useAsync(() => db.lookupSlugNames(unresolved), [unresolved.join(',')])

  const nameMap = useMemo(
    () => new Map<string, string>([...baseNames, ...(extraNames.data ?? new Map<string, string>())]),
    [baseNames, extraNames.data],
  )
  const total = facets.data?.ranges?.total ?? results.data?.total ?? 0

  /* A creator or character the catalog knows but has no credits for. Worth
     naming: "Nothing matches" reads as a broken filter, and the honest answer
     is that the credit data has not been harvested for them yet. */
  const soleCredit = [
    ...debounced.creators, ...debounced.characters,
  ]
  const uncredited =
    soleCredit.length === 1 && countActive(debounced) === 1 && total === 0
      ? nameMap.get(soleCredit[0]) ?? soleCredit[0]
      : null
  const countPending = facets.loading || results.loading || filters !== debounced

  const activeCount = useMemo(() => countActive(filters), [filters])

  /* --------- Popular filters: derived from the real catalog only --------- */
  const popular = useMemo(() => {
    const out: { label: string; on: boolean; apply: () => void }[] = []
    const marvel = facets.data?.publishers.find((publisher) => publisher.slug === 'marvel')
    if (marvel || filters.publishers.includes('marvel')) {
      out.push({
        label: nameMap.get('marvel') ?? 'Marvel',
        on: filters.publishers.includes('marvel'),
        apply: () => setFilters({
          ...filters,
          publishers: filters.publishers.includes('marvel')
            ? filters.publishers.filter((slug) => slug !== 'marvel')
            : [...filters.publishers, 'marvel'],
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
    const ranges = facets.data?.ranges
    if (filters.issueCountMax === 30 || (ranges?.issueCountMin != null && ranges.issueCountMin <= 30)) {
      out.push({
        label: '30 issues or fewer',
        on: filters.issueCountMax === 30,
        apply: () => setFilters({ ...filters, issueCountMax: filters.issueCountMax === 30 ? null : 30 }),
      })
    }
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

  const smartRules = filtersToRules(filters)
  const unsupported = filters.issueCountMin != null || filters.issueCountMax != null || filters.hideUnknownDates
  const canSaveSmart = smartRules.rules.length > 0 && !unsupported

  async function convertToSmartPlaylist() {
    if (!user || !smartName.trim() || !canSaveSmart || savingSmart) return
    const comicRules = filtersToRules({ ...filters, media: ['comic'] })
    setSavingSmart(true)
    let createdId: string | undefined
    try {
      if (setup?.folderId && !(await db.listFolders()).some((folder) => folder.id === setup.folderId && folder.user_id === user.id)) {
        toast.push('That Library folder is unavailable', 'err')
        return
      }
      if (setup?.playlistId) {
        const existing = await db.getPlaylist(setup.playlistId)
        const existingRules = await db.getSmartRules(setup.playlistId)
        if (!existing || existing.user_id !== user.id || existing.kind === 'manual' || existingRules?.definition?.rules?.length) {
          toast.push('This playlist already has rules or is unavailable', 'err')
          return
        }
        await db.saveSmartRules(existing.id, comicRules, existingRules?.sort_by ?? 'publication_asc', existingRules?.result_limit ?? null)
        toast.push('Playlist rules saved')
        navigate(`/playlist/${existing.id}`, { replace: true })
        return
      }
      const pl = await db.createPlaylist(user.id, smartName.trim(), setup?.kind ?? 'smart', setup?.folderId ?? null)
      createdId = pl.id
      await db.saveSmartRules(pl.id, comicRules, 'publication_asc')
      toast.push('Playlist created')
      navigate(`/playlist/${pl.id}`)
    } catch (error) {
      if (createdId) await db.deletePlaylist(createdId).catch(() => {})
      toast.push(error instanceof Error ? error.message : 'Could not create playlist', 'err')
    } finally { setSavingSmart(false) }
  }

  const filterPane = (
    <FilterBody
      filters={filters} setFilters={setFilters}
      facets={facets.data} names={nameMap}
      category={category} setCategory={setCategory}
    />
  )

  return (
    <div className="animate-rise mx-auto w-full max-w-screen-2xl lg:px-8 lg:pt-6">
      <div className="min-w-0">
        {/* ----------------------------- header ---------------------------- */}
        <header className="px-4 pt-5 md:px-6 lg:px-0 lg:pt-0">
          {setup ? <PageBack fallback="/library" className="mb-1" /> : null}
          <h1 className="text-[26px] font-extrabold tracking-tight">{setup ? `Set up ${setupLabel}` : 'Explore'}</h1>

          {setup ? <p className="mt-1 text-sm text-ink-2">Choose filters for “{setup.name}”, then save the rules.</p> : null}
          <div className="relative mt-3">
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-3" />
            <input
              value={filters.q}
              onChange={(e) => setFilters({ ...filters, q: e.target.value })}
              placeholder="Search comic series…"
              className="focusable h-12 w-full rounded-full border border-line-hi bg-surface pl-11 pr-4 text-[15px] text-ink placeholder:text-ink-3"
            />
          </div>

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
          {comicPresets.length > 0 ? (
            <div className="mt-3">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-3">Your presets</p>
              <div className="flex flex-wrap gap-2">
                {comicPresets.map((s) => (
                  <Chip
                    key={s.id}
                    onClick={() => setFilters({ ...s.definition as FilterState, media: [] })}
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
              size="sm" onClick={() => setSheetOpen(true)}
            >
              <FilterIcon className="h-4 w-4" />
              Filters{activeCount ? ` · ${activeCount}` : ''}
            </Button>
            <select
              value={filters.sort}
              onChange={(e) => setFilters({ ...filters, sort: e.target.value as FilterState['sort'] })}
              aria-label="Sort results"
              className="focusable h-10 rounded-lg border border-line-hi bg-surface px-2 text-[12.5px] font-semibold text-ink-2 sm:h-8"
            >
              <option value="relevance">Relevance</option>
              <option value="title_asc">Title A–Z</option>
              <option value="year_desc">Newest first</option>
              <option value="year_asc">Oldest first</option>
              <option value="starters">Good places to start</option>
              <option value="established">Long-running</option>
              <option value="issues_desc">Longest run</option>
              <option value="issues_asc">Shortest run</option>
            </select>
            <span className="ml-auto text-[12.5px] tnum text-ink-3">
              {countPending ? 'Searching…' : `${total.toLocaleString()} ${total === 1 ? 'result' : 'results'}`}
            </span>
          </div>

          {user && (setup || activeCount > 0 || smartRules.rules.length > 0) ? (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {!setup ? <Button size="sm" variant="ghost" onClick={() => setSaveOpen(true)}>Save preset</Button> : null}
              <Button size="sm" variant={setup ? 'primary' : 'ghost'} disabled={!canSaveSmart} onClick={() => setSmartOpen(true)}>
                <SparkIcon className="h-4 w-4" /> {setup ? 'Review and save playlist' : 'Make smart playlist'}
              </Button>
            </div>
          ) : null}
          {unsupported ? <p className="mt-2 text-xs text-ink-2">Remove issue-count and unknown-date filters before saving playlist rules.</p> : null}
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
              title={uncredited ? `No recorded work for ${uncredited}` : 'Nothing matches'}
              body={
                uncredited
                  ? `${uncredited} is in the catalog, but no series has a credit or appearance recorded yet. Credits arrive with each issue harvest, so this fills in over time rather than meaning they did no work.`
                  : activeCount > 0
                  ? 'Try removing a filter — exclusions in particular can empty a result set fast.'
                  : debounced.q.trim() ? 'Try another title or a shorter search.' : 'The catalog has no series loaded yet.'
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
          <>
            {setup && canSaveSmart ? (
              <Button variant="primary" size="lg" onClick={() => { setSheetOpen(false); setSmartOpen(true) }}>Review playlist</Button>
            ) : null}
            <Button variant={setup && canSaveSmart ? 'secondary' : 'primary'} size="lg" onClick={() => setSheetOpen(false)}>
              {countPending || facets.error || results.error ? 'Done' : `Show ${total.toLocaleString()} ${total === 1 ? 'result' : 'results'}`}
            </Button>
          </>
        }
      >
        <div className="-mx-4 -my-4 flex h-[min(58dvh,32rem)] flex-col">
          {facets.error ? <div className="p-4"><ErrorBox error={facets.error} retry={facets.reload} /></div> : null}
          {facets.data ? filterPane : facets.loading ? <p className="p-4 text-sm text-ink-2" role="status">Loading filters…</p> : null}
        </div>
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
        open={smartOpen} onClose={() => setSmartOpen(false)} title={setup?.playlistId ? `Set rules for ${setup.name}` : `New ${setupLabel}`}
        footer={
          <>
            <Button onClick={() => setSmartOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={convertToSmartPlaylist} busy={savingSmart} disabled={!smartName.trim() || !canSaveSmart}>
              {setup?.playlistId ? 'Save rules' : 'Create playlist'}
            </Button>
          </>
        }
      >
        <input
          aria-label="Playlist name" readOnly={Boolean(setup?.playlistId)} value={smartName} onChange={(e) => setSmartName(e.target.value)} autoFocus
          placeholder="e.g. Everything with Doctor Doom"
          className="focusable h-11 w-full rounded-xl border border-line-hi bg-surface px-3 text-[15px] text-ink placeholder:text-ink-3"
        />
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">
          The playlist stores these filters as rules and re-runs them against the
          database every time you open it. Everything is a plain SQL query — no
          external service is involved.
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Tag>{smartRules.rules.length} rule{smartRules.rules.length === 1 ? '' : 's'}</Tag>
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
