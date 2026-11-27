import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useAsync } from '@/hooks/useAsync'
import * as db from '@/lib/db'
import * as books from '@/lib/books'
import { loadContinueReading } from '@/lib/continueReading'
import { Cover, ProgressBar, SectionHead, RailSkeleton, Empty, Button, ErrorBox } from '@/components/ui'
import { SeriesCard, JourneyCard, Rail } from '@/components/catalog'
import { PlayIcon, ChevronIcon, CompassIcon } from '@/components/Icons'
import { pct } from '@/lib/format'

export default function Home() {
  const { user, loading: authLoading } = useAuth()
  const cont = useAsync(() => user ? loadContinueReading(user.id) : Promise.resolve([]), [user?.id])

  /* ---- Journeys the reader has saved ---- */
  const journeys = useAsync(async () => {
    const all = await db.listJourneys()
    if (!user) return { all: all.slice(0, 10), mine: [] as typeof all }
    const saved = await db.listUserJourneys()
    const savedIds = new Set(saved.map((s) => s.journey_id))
    return { all: all.slice(0, 10), mine: all.filter((j) => savedIds.has(j.id)) }
  }, [user?.id])

  /* ---- Books and graphic novels. Alphabetical; no recommender. ---- */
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

  const [hero, ...otherReading] = (user && !cont.loading ? cont.data : null) ?? []

  const featuredJourney = useMemo(() => journeys.data?.all?.[0] ?? null, [journeys.data])

  return (
    <div className="animate-rise">
      {hero ? (
        <section aria-labelledby="continue-reading-title" className="px-4 pt-4 md:px-6 lg:px-8">
          <div className="continue-reading-hero grid items-center gap-4 overflow-hidden rounded-xl border border-line bg-elev p-4 sm:gap-6 sm:p-6">
            <Cover src={hero.coverUrl} title={hero.seriesName} slug={hero.seriesSlug ?? hero.issueId}
              eager className="w-full !rounded-lg shadow-lift" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <h2 id="continue-reading-title" className="text-xs font-semibold text-ink-2">Continue reading</h2>
                <Link to="/history" className="focusable text-xs font-semibold text-ink-2 underline-offset-4 hover:text-ink hover:underline">Read history</Link>
              </div>
              <p className="mt-1 break-words text-[clamp(1.4rem,3.7vw,3rem)] font-extrabold leading-tight tracking-tight">{hero.seriesName}</p>
              <p className="mt-1 text-sm font-medium text-ink-2">
                {hero.number ? `Issue #${hero.number}` : 'Your next issue'}
                {hero.issueTitle ? ` · ${hero.issueTitle}` : ''}
              </p>
              <div className="mt-3 max-w-xs">
                <p className="mb-1.5 text-xs text-ink-2">{hero.done} of {hero.total} read</p>
                <ProgressBar value={pct(hero.done, hero.total)} />
              </div>
              <Link to={`/issue/${hero.issueId}`} className="focusable mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-bold text-white hover:bg-accent-hi">
                <PlayIcon /> {hero.inProgress ? 'Resume issue' : 'Open next issue'}
              </Link>
            </div>
          </div>
          {otherReading.length ? (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {otherReading.map((item) => (
                <li key={item.issueId}>
                  <Link to={`/issue/${item.issueId}`} className="focusable flex min-h-16 items-center gap-3 rounded-lg border border-line bg-elev p-2 hover:bg-surface">
                    <Cover src={item.coverUrl} title={item.seriesName} slug={item.issueId} className="w-9 shrink-0 !rounded-sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{item.seriesName}</span>
                      <span className="block text-xs text-ink-2">{item.inProgress ? 'Resume' : 'Next up'}{item.number ? ` · Issue #${item.number}` : ''}</span>
                    </span>
                    <ChevronIcon className="h-4 w-4 shrink-0 text-ink-2" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : authLoading || (user && cont.loading) ? (
        <div className="mx-4 mt-4 h-40 skeleton rounded-xl md:mx-6 lg:mx-8" aria-label="Loading reading progress" role="status" />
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

      {user && cont.error ? <ErrorBox error="Could not load Continue Reading." retry={cont.reload} /> : null}
      {user && !cont.loading && !hero ? (
        <Link to="/history" className="focusable mx-4 mt-4 inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-ink-2 hover:text-ink md:mx-6 lg:mx-8">
          Read history <ChevronIcon className="h-4 w-4" />
        </Link>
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
