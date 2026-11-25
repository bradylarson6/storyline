import { useNavigate, useParams } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import * as db from '@/lib/db'
import { Empty, ErrorBox, Tag, Unknown, CoverSkeleton } from '@/components/ui'
import { SeriesCard } from '@/components/catalog'
import { ChevronLeft } from '@/components/Icons'

export default function CharacterDetail() {
  const { slug = '' } = useParams()
  const nav = useNavigate()

  const character = useAsync(() => db.getCharacterBySlug(slug), [slug])
  const cid = character.data?.id as string | undefined
  const series = useAsync(async () => (cid ? db.getCharacterSeries(cid) : []), [cid])

  if (character.loading) {
    return <div className="px-4 py-6 lg:px-8"><div className="skeleton h-8 w-1/2 rounded" /></div>
  }
  if (character.error) return <ErrorBox error={character.error} retry={character.reload} />
  if (!character.data) return <Empty title="Character not found" body={`No character with the slug “${slug}”.`} />

  const c = character.data

  return (
    <div className="animate-rise px-4 pt-4 md:px-6 lg:px-8">
      <button
        type="button" onClick={() => nav(-1)} aria-label="Back"
        className="focusable -ml-1 mb-3 grid h-9 w-9 place-items-center rounded-full text-ink-2 hover:bg-white/[0.07] md:hidden"
      >
        <ChevronLeft />
      </button>

      <h1 className="text-[26px] font-extrabold tracking-tight">{c.name}</h1>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {(c.universes as unknown as { name: string } | null)?.name
          ? <Tag>{(c.universes as unknown as { name: string }).name}</Tag> : null}
      </div>
      <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-ink-2">
        {c.intro ?? <Unknown>No introduction has been recorded for this character.</Unknown>}
      </p>
      {c.first_appearance_note ? (
        <p className="mt-2 text-[12.5px] text-ink-3">
          First appearance: {c.first_appearance_note}
        </p>
      ) : null}

      <h2 className="mb-3 mt-8 text-[12px] font-bold uppercase tracking-wider text-ink-3">
        Appears in
      </h2>
      {series.loading ? (
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => <CoverSkeleton key={i} />)}
        </div>
      ) : (series.data?.length ?? 0) === 0 ? (
        <p className="pb-12 text-[13px] text-ink-3">
          <Unknown>No series appearances have been recorded for this character yet.</Unknown>
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-3 pb-12 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
          {series.data!.map((s) => <SeriesCard key={s.id} s={s} />)}
        </div>
      )}
    </div>
  )
}
