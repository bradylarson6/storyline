import { Link } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import * as db from '@/lib/db'
import { Cover, Empty, ErrorBox, Tag } from '@/components/ui'
import { RouteIcon, PlusIcon } from '@/components/Icons'

export default function Journeys() {
  const { user } = useAuth()
  const journeys = useAsync(() => db.listJourneys(), [])
  const mine = useAsync(async () => (user ? db.listUserJourneys() : []), [user?.id])
  const savedIds = new Set((mine.data ?? []).map((m) => m.journey_id))

  return (
    <div className="animate-rise px-4 pt-5 md:px-6 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-extrabold tracking-tight">Journeys</h1>
          <p className="mt-1.5 max-w-xl text-[13.5px] leading-relaxed text-ink-3">
            Hand-built reading orders. Each one is versioned — if a journey changes after
            you start it, you keep your sequence until you choose to take the update.
          </p>
        </div>
        {/* The paste importer existed but nothing linked to it, so it was
            reachable only by typing /import. */}
        <Link
          to="/import"
          className="focusable inline-flex h-10 shrink-0 select-none items-center justify-center gap-2 rounded-xl border border-line-hi bg-surface px-4 text-[13.5px] font-semibold text-ink transition-all duration-150 hover:bg-surface-hi"
        >
          <PlusIcon className="h-4 w-4" /> Paste a reading order
        </Link>
      </div>

      {journeys.error ? (
        <ErrorBox error={journeys.error} retry={journeys.reload} />
      ) : journeys.loading ? (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="skeleton h-40 rounded-2xl" />
          ))}
        </div>
      ) : (journeys.data?.length ?? 0) === 0 ? (
        <Empty
          icon={<RouteIcon className="h-7 w-7" />}
          title="No journeys yet"
          body="Curated reading orders have not been loaded into the catalog yet. Everything else in Storyline works without them."
        />
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 pb-10 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {journeys.data!.map((j) => (
            <Link
              key={j.id} to={`/journeys/${j.slug}`}
              className="focusable group relative block overflow-hidden rounded-2xl border border-line"
            >
              <div className="relative h-[150px]">
                <Cover
                  src={j.cover_url} title={j.title} slug={j.slug} shape="wide"
                  className="!absolute !inset-0 !h-full !w-full !rounded-none transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/92 via-black/45 to-transparent" />
              </div>
              <div className="absolute inset-x-0 bottom-0 p-4">
                <div className="mb-1.5 flex flex-wrap gap-1.5">
                  {savedIds.has(j.id) ? <Tag className="!text-accent">Saved</Tag> : null}
                  {(j.universes as unknown as { name: string } | null)?.name
                    ? <Tag>{(j.universes as unknown as { name: string }).name}</Tag> : null}
                  {(j.continuities as unknown as { name: string } | null)?.name
                    ? <Tag>{(j.continuities as unknown as { name: string }).name}</Tag> : null}
                </div>
                <h2 className="text-[16px] font-bold leading-tight text-white">{j.title}</h2>
                {j.description ? (
                  <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-white/65">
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
