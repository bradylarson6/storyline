import { useMemo, useState } from 'react'
import type { FilterState, MediaKind, SeriesStatus } from '@/types/db'
import type { Facets, FacetValue } from '@/lib/db'
import { Checkbox, Switch, Button, Chip } from './ui'
import { CloseIcon, SparkIcon, UserIcon, CogIcon, BookIcon, ListIcon, HeartIcon } from './Icons'
import { mediaLabel, statusLabel } from '@/lib/format'

export type CategoryId =
  | 'universe' | 'characters' | 'creators' | 'publication' | 'genre' | 'experience'

const CATEGORIES: { id: CategoryId; label: string; Icon: typeof SparkIcon }[] = [
  { id: 'publication',label: 'Publication',           Icon: BookIcon },
  { id: 'universe',   label: 'Universe & Continuity', Icon: SparkIcon },
  { id: 'characters', label: 'Characters & Teams',    Icon: HeartIcon },
  { id: 'creators',   label: 'Creators',              Icon: UserIcon },
  { id: 'genre',      label: 'Genre & Themes',        Icon: ListIcon },
  { id: 'experience', label: 'Reading Experience',    Icon: CogIcon },
]

type Setter = (f: FilterState) => void

const toggle = (arr: string[], v: string) =>
  arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]

/**
 * One facet list. `excludeKey` enables the exclusion control: including and
 * excluding are mutually exclusive for a given value, which is what makes
 * "Marvel but not Ultimate" expressible.
 */
function FacetList({
  values, names, selected, excluded, onInclude, onExclude, search = true, emptyNote,
}: {
  values: FacetValue[]
  names: Map<string, string>
  selected: string[]
  excluded?: string[]
  onInclude: (slug: string) => void
  onExclude?: (slug: string) => void
  search?: boolean
  emptyNote?: string
}) {
  const [q, setQ] = useState('')
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return values.slice(0, 80)
    return values
      .filter((v) => (names.get(v.slug) ?? v.slug).toLowerCase().includes(needle))
      .slice(0, 80)
  }, [values, q, names])

  if (!values.length) {
    return (
      <p className="px-2 py-3 text-[12.5px] leading-relaxed text-ink-3">
        {emptyNote ?? 'No options are available for these results.'}
      </p>
    )
  }

  return (
    <div>
      {search && values.length > 12 ? (
        <input
          value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search available options" placeholder="Search options"
          className="focusable mb-2 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-[13px] text-ink placeholder:text-ink-3"
        />
      ) : null}
      {shown.length === 0 ? <p className="px-2 py-3 text-sm text-ink-3">No matching options.</p> : null}
      <div className="max-h-56 overflow-y-auto pr-0.5">
        {shown.map((v) => {
          const isEx = excluded?.includes(v.slug) ?? false
          return (
            <div key={v.slug} className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                <Checkbox
                  checked={isEx ? true : selected.includes(v.slug)}
                  tone={isEx ? 'exclude' : 'include'}
                  onChange={() => (isEx ? onExclude?.(v.slug) : onInclude(v.slug))}
                  label={
                    <span className={isEx ? 'text-red-200 line-through' : undefined}>
                      {names.get(v.slug) ?? v.slug}
                    </span>
                  }
                  count={v.n}
                />
              </div>
              {onExclude ? (
                <button
                  type="button"
                  onClick={() => onExclude(v.slug)}
                  title={isEx ? 'Stop excluding' : 'Exclude'}
                  aria-label={isEx ? `Stop excluding ${v.slug}` : `Exclude ${v.slug}`}
                  className={`focusable grid h-7 w-7 shrink-0 place-items-center rounded-md transition-opacity ${
                    isEx
                      ? 'text-red-300 opacity-100'
                      : 'text-ink-3 hover:bg-white/10 hover:text-red-300'
                  }`}
                >
                  <CloseIcon className="h-3.5 w-3.5" strokeWidth={2.4} />
                </button>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function NumRange({
  label, min, max, bounds, onChange,
}: {
  label: string
  min: number | null
  max: number | null
  bounds: { lo: number | null; hi: number | null }
  onChange: (min: number | null, max: number | null) => void
}) {
  return (
    <div className="px-2 py-2">
      <p className="mb-2 text-[12.5px] font-semibold text-ink-2">{label}</p>
      <div className="flex items-center gap-2">
        <input
          aria-label={`${label} minimum`} type="number" inputMode="numeric" value={min ?? ''}
          placeholder={bounds.lo != null ? String(bounds.lo) : 'Any'}
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value), max)}
          className="focusable h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 text-[13px] tnum text-ink placeholder:text-ink-3"
        />
        <span className="text-[12px] text-ink-3">to</span>
        <input
          aria-label={`${label} maximum`} type="number" inputMode="numeric" value={max ?? ''}
          placeholder={bounds.hi != null ? String(bounds.hi) : 'Any'}
          onChange={(e) => onChange(min, e.target.value === '' ? null : Number(e.target.value))}
          className="focusable h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 text-[13px] tnum text-ink placeholder:text-ink-3"
        />
      </div>
    </div>
  )
}

export function FilterBody({
  filters, setFilters, facets, names, category, setCategory,
}: {
  filters: FilterState
  setFilters: Setter
  facets: Facets | null
  names: Map<string, string>
  category: CategoryId
  setCategory: (c: CategoryId) => void
}) {
  const f = filters
  const ranges = facets?.ranges

  const available: Record<CategoryId, boolean> = {
    publication: true,
    universe: Boolean(facets?.universes.length || facets?.continuities.length),
    characters: Boolean(facets?.characters.length),
    creators: Boolean(facets?.creators.length),
    genre: Boolean(facets?.genres.length || facets?.themes.length),
    experience: true,
  }
  const activeCategory = available[category] ? category : 'publication'

  const body = () => {
    switch (activeCategory) {
      case 'universe':
        return (
          <div className="grid gap-5 sm:grid-cols-2">
            <section>
              <p className="mb-1 px-2 text-[12px] font-bold uppercase tracking-wide text-ink-3">Universe</p>
              <FacetList
                values={facets?.universes ?? []} names={names}
                selected={f.universes} excluded={f.excludeUniverses}
                onInclude={(s) => setFilters({
                  ...f, universes: toggle(f.universes, s),
                  excludeUniverses: f.excludeUniverses.filter((x) => x !== s),
                })}
                onExclude={(s) => setFilters({
                  ...f, excludeUniverses: toggle(f.excludeUniverses, s),
                  universes: f.universes.filter((x) => x !== s),
                })}
              />
            </section>
            <section>
              <p className="mb-1 px-2 text-[12px] font-bold uppercase tracking-wide text-ink-3">Continuity</p>
              <FacetList
                values={facets?.continuities ?? []} names={names}
                selected={f.continuities}
                onInclude={(s) => setFilters({ ...f, continuities: toggle(f.continuities, s) })}
                emptyNote="No continuity options are available for these results."
              />
            </section>
          </div>
        )
      case 'characters':
        return (
          <FacetList
            values={facets?.characters ?? []} names={names}
            selected={f.characters} excluded={f.excludeCharacters}
            onInclude={(s) => setFilters({
              ...f, characters: toggle(f.characters, s),
              excludeCharacters: f.excludeCharacters.filter((x) => x !== s),
            })}
            onExclude={(s) => setFilters({
              ...f, excludeCharacters: toggle(f.excludeCharacters, s),
              characters: f.characters.filter((x) => x !== s),
            })}
            emptyNote="No character options are available for these results."
          />
        )
      case 'creators':
        return (
          <FacetList
            values={facets?.creators ?? []} names={names}
            selected={f.creators} excluded={f.excludeCreators}
            onInclude={(s) => setFilters({
              ...f, creators: toggle(f.creators, s),
              excludeCreators: f.excludeCreators.filter((x) => x !== s),
            })}
            onExclude={(s) => setFilters({
              ...f, excludeCreators: toggle(f.excludeCreators, s),
              creators: f.creators.filter((x) => x !== s),
            })}
            emptyNote="No creator options are available for these results."
          />
        )
      case 'publication':
        return (
          <div className="grid gap-5 sm:grid-cols-2">
            <section>
              <p className="mb-1 px-2 text-[12px] font-bold uppercase tracking-wide text-ink-3">Publisher</p>
              <FacetList
                values={facets?.publishers ?? []} names={names} selected={f.publishers}
                onInclude={(s) => setFilters({ ...f, publishers: toggle(f.publishers, s) })}
              />
              {facets?.publishers.length === 60 ? (
                <p className="px-2 pt-2 text-xs text-ink-3">Showing up to 60 publishers. Search for a title to narrow the list.</p>
              ) : null}
            </section>
            <div>
              <section>
                <p className="mb-1 px-2 text-[12px] font-bold uppercase tracking-wide text-ink-3">Status</p>
                <FacetList
                  values={facets?.statuses ?? []} search={false}
                  names={new Map(Object.entries(statusLabel))}
                  selected={f.statuses}
                  onInclude={(s) => setFilters({ ...f, statuses: toggle(f.statuses, s) as SeriesStatus[] })}
                />
              </section>
              <NumRange
                label="First published" min={f.yearMin} max={f.yearMax}
                bounds={{ lo: ranges?.yearMin ?? null, hi: ranges?.yearMax ?? null }}
                onChange={(a, b) => setFilters({ ...f, yearMin: a, yearMax: b })}
              />
              <NumRange
                label="Issue count" min={f.issueCountMin} max={f.issueCountMax}
                bounds={{ lo: ranges?.issueCountMin ?? null, hi: ranges?.issueCountMax ?? null }}
                onChange={(a, b) => setFilters({ ...f, issueCountMin: a, issueCountMax: b })}
              />
            </div>
          </div>
        )
      case 'genre':
        return (
          <div className="grid gap-5 sm:grid-cols-2">
            <section>
              <p className="mb-1 px-2 text-[12px] font-bold uppercase tracking-wide text-ink-3">Genre</p>
              <FacetList
                values={facets?.genres ?? []} names={names}
                selected={f.genres} excluded={f.excludeGenres}
                onInclude={(s) => setFilters({
                  ...f, genres: toggle(f.genres, s),
                  excludeGenres: f.excludeGenres.filter((x) => x !== s),
                })}
                onExclude={(s) => setFilters({
                  ...f, excludeGenres: toggle(f.excludeGenres, s),
                  genres: f.genres.filter((x) => x !== s),
                })}
                emptyNote="No genre options are available for these results."
              />
            </section>
            <section>
              <p className="mb-1 px-2 text-[12px] font-bold uppercase tracking-wide text-ink-3">Themes</p>
              <FacetList
                values={facets?.themes ?? []} names={names} selected={f.themes}
                onInclude={(s) => setFilters({ ...f, themes: toggle(f.themes, s) })}
                emptyNote="No theme options are available for these results."
              />
            </section>
          </div>
        )
      case 'experience':
        return (
          <div className="px-2">
            {f.beginnerOnly ? (
              <Switch
                checked={f.beginnerOnly} onChange={(v) => setFilters({ ...f, beginnerOnly: v })}
                label="Beginner friendly"
                hint="Only series flagged as a reasonable first read."
              />
            ) : null}
            {f.standaloneOnly ? (
              <Switch
                checked={f.standaloneOnly} onChange={(v) => setFilters({ ...f, standaloneOnly: v })}
                label="Self-contained"
                hint="Readable without having read anything else first."
              />
            ) : null}
            {f.essentialOnly ? (
              <Switch
                checked={f.essentialOnly} onChange={(v) => setFilters({ ...f, essentialOnly: v })}
                label="Essential only"
                hint="Series marked essential by a curated journey."
              />
            ) : null}
            <Switch
              checked={f.hideUnknownDates} onChange={(v) => setFilters({ ...f, hideUnknownDates: v })}
              label="Hide unknown publication dates"
              hint="Some records have no verified date. They are shown as “Unknown” rather than guessed."
            />
            <div className="mt-4 border-t border-line pt-4">
              <p className="mb-2 text-[12px] font-bold uppercase tracking-wide text-ink-3">Media type</p>
              <div className="flex flex-wrap gap-2">
                {(facets?.media ?? []).map((m) => (
                  <Chip
                    key={m.slug}
                    active={f.media.includes(m.slug as MediaKind)}
                    onClick={() => setFilters({ ...f, media: toggle(f.media, m.slug) as MediaKind[] })}
                  >
                    {mediaLabel[m.slug as MediaKind] ?? m.slug}
                    <span className="text-ink-3">{m.n}</span>
                  </Chip>
                ))}
              </div>
            </div>
          </div>
        )
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
      <nav aria-label="Filter categories" className="flex shrink-0 flex-wrap gap-1 border-b border-line p-2 sm:w-44 sm:flex-col sm:flex-nowrap sm:overflow-y-auto sm:border-b-0 sm:border-r">
        {CATEGORIES.filter(({ id }) => available[id]).map(({ id, label, Icon }) => (
          <button
            key={id} type="button" aria-pressed={activeCategory === id} onClick={() => setCategory(id)}
            className={`focusable flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-2.5 text-left text-[12.5px] font-medium leading-tight transition-colors sm:min-h-[46px] sm:w-full sm:whitespace-normal ${
              activeCategory === id ? 'bg-accent/10 text-accent' : 'text-ink-2 hover:bg-white/[0.05]'
            }`}
          >
            <Icon className="h-[17px] w-[17px] shrink-0" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div key={activeCategory} className="min-w-0 flex-1 overflow-y-auto px-3 py-4 sm:px-4">{body()}</div>
    </div>
  )
}

/** Removable chips summarising everything currently applied. */
export function ActiveChips({
  filters, setFilters, names,
}: { filters: FilterState; setFilters: Setter; names: Map<string, string> }) {
  const f = filters
  const nm = (s: string) => names.get(s) ?? s
  const chips: { key: string; label: string; tone?: 'exclude'; clear: () => void }[] = []

  const push = (
    arr: string[], key: keyof FilterState, prefix = '', tone?: 'exclude',
  ) => arr.forEach((s) => chips.push({
    key: `${String(key)}-${s}`,
    label: `${prefix}${nm(s)}`,
    tone,
    clear: () => setFilters({ ...f, [key]: (f[key] as string[]).filter((x) => x !== s) } as FilterState),
  }))

  push(f.universes, 'universes')
  push(f.continuities, 'continuities')
  push(f.publishers, 'publishers')
  push(f.genres, 'genres')
  push(f.themes, 'themes')
  push(f.characters, 'characters')
  push(f.creators, 'creators')
  push(f.media, 'media')
  push(f.statuses, 'statuses')
  push(f.excludeUniverses, 'excludeUniverses', 'Not ', 'exclude')
  push(f.excludeCharacters, 'excludeCharacters', 'Not ', 'exclude')
  push(f.excludeCreators, 'excludeCreators', 'Not ', 'exclude')
  push(f.excludeGenres, 'excludeGenres', 'Not ', 'exclude')

  if (f.beginnerOnly) chips.push({ key: 'beg', label: 'Beginner friendly', clear: () => setFilters({ ...f, beginnerOnly: false }) })
  if (f.standaloneOnly) chips.push({ key: 'std', label: 'Self-contained', clear: () => setFilters({ ...f, standaloneOnly: false }) })
  if (f.essentialOnly) chips.push({ key: 'ess', label: 'Essential only', clear: () => setFilters({ ...f, essentialOnly: false }) })
  if (f.hideUnknownDates) chips.push({ key: 'hud', label: 'Known dates only', clear: () => setFilters({ ...f, hideUnknownDates: false }) })
  if (f.yearMin != null || f.yearMax != null) {
    chips.push({
      key: 'yr',
      label: `${f.yearMin ?? '…'}–${f.yearMax ?? '…'}`,
      clear: () => setFilters({ ...f, yearMin: null, yearMax: null }),
    })
  }
  if (f.issueCountMin != null || f.issueCountMax != null) {
    chips.push({
      key: 'ic',
      label: `${f.issueCountMin ?? '…'}–${f.issueCountMax ?? '…'} issues`,
      clear: () => setFilters({ ...f, issueCountMin: null, issueCountMax: null }),
    })
  }

  if (!chips.length) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <Chip key={c.key} tone={c.tone} onRemove={c.clear}>{c.label}</Chip>
      ))}
      <button
        type="button"
        onClick={() => setFilters({ ...f, ...clearedFacets() })}
        className="focusable ml-1 self-center text-[12.5px] font-semibold text-ink-3 underline underline-offset-2 hover:text-ink"
      >
        Reset
      </button>
    </div>
  )
}

export function clearedFacets() {
  return {
    media: [], universes: [], continuities: [], publishers: [], genres: [], themes: [],
    characters: [], creators: [], statuses: [],
    excludeUniverses: [], excludeCharacters: [], excludeCreators: [], excludeGenres: [],
    beginnerOnly: false, standaloneOnly: false, essentialOnly: false, hideUnknownDates: false,
    yearMin: null, yearMax: null, issueCountMin: null, issueCountMax: null,
  } satisfies Partial<FilterState>
}

export { CATEGORIES }
export { Button as _B }
