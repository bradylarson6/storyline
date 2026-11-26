import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useAsync } from '@/hooks/useAsync'
import * as db from '@/lib/db'
import * as books from '@/lib/books'
import { supabase } from '@/lib/supabase'
import { Cover, ProgressBar, SectionHead, RailSkeleton, Empty, Button, ErrorBox } from '@/components/ui'
import { SeriesCard, JourneyCard, Rail } from '@/components/catalog'
import { PlayIcon, ChevronIcon, CompassIcon } from '@/components/Icons'
import { pct, plural } from '@/lib/format'

interface ContinueItem {
  issueId: string
  seriesId: string | null
  seriesSlug: string | null
  seriesName: string
  number: string | null
  coverUrl: string | null
  done: number
  total: number
}

/** Home: one large featured surface, then compact rails. */
export default function Home() {
  const { user } = useAuth()
  const [heroIdx, setHeroIdx] = useState(0)

  /* ---- Continue reading: derived entirely from reading_progress ---- */
  const cont = useAsync<ContinueItem[]>(async () => {
    if (!user) return []
    const recent = await db.recentlyRead(16)
    const issueIds = recent.map((r) => r.issue_id).filter(Boolean) as string[]
    if (!issueIds.length) return []

    const { data: units } = await supabase
      .from('readable_units')
      .select('issue_id,series_id,series_slug,series_name,number,number_sort,cover_url')
      .in('issue_id', issueIds)
    const bySeries = new Map<string, Record<string, unknown>>()
    for (const u of units ?? []) {
      const sid = u.series_id as string | null
      if (!sid || bySeries.has(sid)) continue
      bySeries.set(sid, u)
    }
    const seriesIds = Array.from(bySeries.keys())
    if (!seriesIds.length) return []

    // Per-series totals and completed counts, so "Issue 7 of 25" is real.
    const [{ data: totals }, { data: doneRows }] = await Promise.all([
      supabase.from('series').select('id,issue_count').in('id', seriesIds),
      supabase.from('reading_progress').select('issue_id').eq('status', 'completed'),
    ])
    const doneIds = new Set((doneRows ?? []).map((r) => r.issue_id as string))
    const { data: allIssues } = await supabase
      .from('issues').select('id,series_id').in('series_id', seriesIds).limit(5000)
    const doneBySeries = new Map<string, number>()
    const countBySeries = new Map<string, number>()
    for (const i of allIssues ?? []) {
      const sid = i.series_id as string
      countBySeries.set(sid, (countBySeries.get(sid) ?? 0) + 1)
      if (doneIds.has(i.id as string)) doneBySeries.set(sid, (doneBySeries.get(sid) ?? 0) + 1)
    }
    const declared = new Map((totals ?? []).map((t) => [t.id as string, t.issue_count as number | null]))

    return seriesIds.slice(0, 6).map((sid) => {
      const u = bySeries.get(sid)!
      return {
        issueId: u.issue_id as string,
        seriesId: sid,
        seriesSlug: (u.series_slug as string) ?? null,
        seriesName: (u.series_name as string) ?? 'Unknown series',
        number: (u.number as string) ?? null,
        coverUrl: (u.cover_url as string) ?? null,
        done: doneBySeries.get(sid) ?? 0,
        total: countBySeries.get(sid) || declared.get(sid) || 0,
      }
    })
  }, [user?.id])

  /* ---- Journeys the reader has saved ---- */
  const journeys = useAsync(async () => {
    const all = await db.listJourneys()
    if (!user) return { all: all.slice(0, 10), mine: [] as typeof all }
    const saved = await db.listUserJourneys()
    const savedIds = new Set(saved.map((s) => s.journey_id))
    return { all: all.slice(0, 10), mine: all.filter((j) => savedIds.has(j.id)) }
  }, [user?.id])

  /* ---- Books and graphic novels. Newest first; no recommender. ---- */
  const shelf = useAsync(() => books.listBooks(18), [])

  /* ---- A beginner-friendly shelf. Deterministic query, no recommender. ---- */
  const starters = useAsync(async () => {
    // `beginner_friendly` is null for all 18,149 series -- Metron supplies no
    // such flag -- so the server's `starters` ordering stands in for it: short,
    // finished runs that actually have cover art, meatiest first. Previously
    // this ran two queries and fell back client-side; the fallback also let
    // through series with no artwork, which looks broken on a shelf that is
    // entirely covers.
    const { rows } = await db.exploreSeries({ ...emptyish(), sort: 'starters' }, 18, 0)
    return rows
  }, [])

  const hero = cont.data && cont.data.length > 0 ? cont.data[Math.min(heroIdx, cont.data.length - 1)] : null
  const heroCount = cont.data?.length ?? 0

  const featuredJourney = useMemo(() => journeys.data?.all?.[0] ?? null, [journeys.data])

  return (
    <div className="animate-rise">
      {/* ------------------------------- hero ------------------------------- */}
      {hero ? (
        <section className="px-4 pt-4 md:px-6 lg:px-8">
          <Link
            to={hero.seriesSlug ? `/series/${hero.seriesSlug}` : '/library'}
            className="focusable group relative block overflow-hidden rounded-2xl"
          >
            <div className="relative aspect-[16/10] w-full sm:aspect-[21/9] lg:aspect-[24/9]">
              <Cover
                src={hero.coverUrl} title={hero.seriesName} slug={hero.seriesSlug ?? hero.issueId}
                shape="wide" eager
                className="!absolute !inset-0 !h-full !w-full !rounded-none"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black via-black/55 to-black/10" />
              <div className="absolute inset-0 bg-gradient-to-r from-black/70 to-transparent" />
            </div>
            <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-4 sm:p-6">
              <div className="min-w-0 flex-1">
                <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-white/55">
                  Continue reading
                </p>
                <h2 className="mt-1.5 line-clamp-2 text-[21px] font-extrabold leading-tight tracking-tight text-white sm:text-[28px]">
                  {hero.seriesName}
                </h2>
                <p className="mt-1 text-[12.5px] text-white/65">
                  {hero.number ? `Issue #${hero.number}` : 'Issue unknown'}
                  {hero.total ? ` of ${hero.total}` : ''}
                </p>
                <div className="mt-3 max-w-[280px]">
                  <ProgressBar value={pct(hero.done, hero.total)} />
                </div>
              </div>
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent text-white shadow-lift transition-transform duration-200 group-hover:scale-105 sm:h-14 sm:w-14">
                <PlayIcon className="ml-0.5 h-5 w-5" />
              </span>
            </div>
          </Link>

          {heroCount > 1 ? (
            <div className="mt-3 flex justify-center gap-1.5">
              {cont.data!.slice(0, 6).map((_, i) => (
                <button
                  key={i} type="button" aria-label={`Show item ${i + 1}`}
                  onClick={() => setHeroIdx(i)}
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    i === heroIdx ? 'w-5 bg-ink-2' : 'w-1.5 bg-white/20'
                  }`}
                />
              ))}
            </div>
          ) : null}
        </section>
      ) : featuredJourney ? (
        <section className="px-4 pt-4 md:px-6 lg:px-8">
          <Link
            to={`/journeys/${featuredJourney.slug}`}
            className={`focusable group grid overflow-hidden rounded-xl border border-line bg-elev ${featuredJourney.cover_url ? 'sm:grid-cols-[minmax(0,1fr)_42%]' : ''}`}
          >
            {featuredJourney.cover_url ? (
              <div className="relative order-first min-h-40 overflow-hidden sm:order-last sm:min-h-60">
                <Cover
                  src={featuredJourney.cover_url} title={featuredJourney.title} slug={featuredJourney.slug} shape="wide" eager
                  className="journey-card-crop !absolute !inset-0 !h-full !w-full !rounded-none"
                />
              </div>
            ) : null}
            <div className="flex min-w-0 flex-col justify-center p-4 sm:p-6 lg:p-8">
              <p className="text-[11px] font-bold uppercase tracking-widest text-accent">Featured journey</p>
              <h2 className="mt-2 text-xl font-bold leading-tight text-ink sm:text-[clamp(1.5rem,3vw,2.5rem)]">
                {featuredJourney.title}
              </h2>
              {featuredJourney.description ? (
                <p className="mt-2 line-clamp-2 max-w-md text-sm leading-relaxed text-ink-2 sm:line-clamp-3">
                  {featuredJourney.description}
                </p>
              ) : null}
              <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-ink group-hover:text-accent">
                View reading order <ChevronIcon className="h-4 w-4" />
              </span>
            </div>
          </Link>
        </section>
      ) : null}

      {/* ---------------------------- your journeys -------------------------- */}
      <section className="mt-8">
        <SectionHead
          title={journeys.data?.mine?.length ? 'Your journeys' : 'Curated journeys'}
          sub={journeys.data?.mine?.length ? undefined : 'Hand-built reading orders'}
          action={
            <Link to="/journeys" className="focusable flex shrink-0 items-center gap-0.5 text-[12.5px] font-semibold text-ink-3 hover:text-ink">
              See all <ChevronIcon className="h-3.5 w-3.5" />
            </Link>
          }
        />
        {journeys.loading ? <RailSkeleton n={4} /> : journeys.error ? (
          <ErrorBox error={journeys.error} retry={journeys.reload} />
        ) : (journeys.data?.mine?.length || journeys.data?.all?.length) ? (
          <Rail asGridFrom="lg">
            {(journeys.data.mine.length ? journeys.data.mine : journeys.data.all).map((j) => (
              <JourneyCard
                key={j.id} slug={j.slug} title={j.title}
                subtitle={(j.universes as unknown as { name: string } | null)?.name ?? null}
                coverUrl={j.cover_url}
                className="w-[230px] shrink-0 snap-start lg:w-auto"
              />
            ))}
          </Rail>
        ) : (
          <Empty
            title="No journeys yet"
            body="Curated reading orders will appear here once the catalog has them."
          />
        )}
      </section>

      {/* -------------------------- continue list (rail) --------------------- */}
      {cont.data && cont.data.length > 1 ? (
        <section className="mt-8">
          <SectionHead title="Pick up where you left off" />
          <Rail>
            {cont.data.map((c) => (
              <Link
                key={c.issueId}
                to={c.seriesSlug ? `/series/${c.seriesSlug}` : '/library'}
                className="focusable group block w-[118px] shrink-0 snap-start sm:w-[136px] md:w-auto"
              >
                <div className="relative">
                  <Cover src={c.coverUrl} title={c.seriesName} slug={c.seriesSlug ?? c.issueId} />
                  <div className="absolute inset-x-1.5 bottom-1.5">
                    <ProgressBar value={pct(c.done, c.total)} />
                  </div>
                </div>
                <p className="mt-2 line-clamp-2 text-[13px] font-semibold leading-tight">{c.seriesName}</p>
                <p className="mt-0.5 truncate text-[11.5px] text-ink-3">
                  {c.total ? `${c.done} of ${c.total}` : plural(c.done, 'issue')}
                </p>
              </Link>
            ))}
          </Rail>
        </section>
      ) : null}

      {/* ----------------------------- starters ------------------------------ */}
      <section className="mt-8">
        <SectionHead
          title="Good places to start"
          sub="Short runs and self-contained stories"
          action={
            <Link to="/explore" className="focusable flex shrink-0 items-center gap-0.5 text-[12.5px] font-semibold text-ink-3 hover:text-ink">
              Explore <ChevronIcon className="h-3.5 w-3.5" />
            </Link>
          }
        />
        {starters.loading ? <RailSkeleton /> : starters.error ? (
          <ErrorBox error={starters.error} retry={starters.reload} />
        ) : starters.data?.length ? (
          <Rail>
            {starters.data.map((s) => (
              <SeriesCard key={s.id} s={s} className="w-[118px] shrink-0 snap-start sm:w-[136px] md:w-auto" />
            ))}
          </Rail>
        ) : (
          <Empty
            icon={<CompassIcon className="h-7 w-7" />}
            title="The catalog is empty"
            body="No series have been loaded into the database yet."
            action={<Button onClick={starters.reload}>Reload</Button>}
          />
        )}
      </section>

      {/* ------------------------------- books ------------------------------- */}
      {shelf.data?.length ? (
        <section className="mt-8">
          <SectionHead
            title="Books and graphic novels"
            sub="Covers and ISBNs from Open Library"
          />
          <Rail>
            {shelf.data.map((b) => (
              <Link
                key={b.id} to={`/book/${b.slug}`}
                className="focusable group block w-[118px] shrink-0 snap-start sm:w-[136px] md:w-auto"
              >
                <Cover src={b.cover_url} title={b.title} slug={b.slug} />
                <p className="mt-2 line-clamp-2 text-[13px] font-semibold leading-tight">{b.title}</p>
                <p className="mt-0.5 truncate text-[11.5px] text-ink-3">
                  {b.authors.find((a) => a.role === 'author')?.name ?? 'Author unknown'}
                </p>
              </Link>
            ))}
          </Rail>
        </section>
      ) : null}

      {!user ? (
        <section className="mx-4 mt-10 rounded-2xl border border-line-hi bg-elev p-5 md:mx-6 lg:mx-8">
          <h3 className="text-[16px] font-bold">Keep your place</h3>
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink-3">
            Sign in to build a library, follow journeys and track every issue you read.
            Browsing stays open either way.
          </p>
          <Link to="/signin" className="mt-4 inline-block">
            <Button variant="primary">Sign in</Button>
          </Link>
        </section>
      ) : null}
    </div>
  )
}

function emptyish() {
  return {
    q: '', media: [], universes: [], continuities: [], publishers: [], genres: [], themes: [],
    characters: [], creators: [], statuses: [],
    excludeUniverses: [], excludeCharacters: [], excludeCreators: [], excludeGenres: [],
    beginnerOnly: false, standaloneOnly: false, essentialOnly: false, hideUnknownDates: false,
    yearMin: null, yearMax: null, issueCountMin: null, issueCountMax: null,
    sort: 'relevance' as const,
  }
}
