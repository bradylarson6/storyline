import { useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import { useProgress } from '@/hooks/useProgress'
import { supabase } from '@/lib/supabase'
import * as db from '@/lib/db'
import { Cover, Button, Empty, ErrorBox, Unknown, useToast } from '@/components/ui'
import { ChevronLeft, CheckIcon, ListIcon, ChevronIcon } from '@/components/Icons'
import { fmtDate } from '@/lib/format'
import type { DatePrecision } from '@/types/db'

export default function IssueDetail() {
  const { id = '' } = useParams()
  const { user } = useAuth()
  const nav = useNavigate()
  const toast = useToast()

  const issue = useAsync(async () => {
    const { data, error } = await supabase
      .from('readable_units')
      .select('issue_id,series_id,series_slug,series_name,number,title,issue_title,the_date,date_precision,page_count,cover_url,confidence')
      .eq('issue_id', id).maybeSingle()
    if (error) throw error
    return data
  }, [id])

  const cites = useAsync(async () => (id ? db.getCitations('issue', id) : []), [id])

  // Metron carries credits only on its issue *detail* endpoint, so they are
  // pulled the first time somebody opens the issue rather than harvested for
  // the whole catalog. A fetch failure is non-fatal -- the page still renders,
  // it just cannot say who made this issue.
  const credits = useAsync(async () => {
    if (!id) return { rows: [] as CreditRow[], failed: false }
    const have = await db.getIssueCredits(id)
    if (have.length > 0) return { rows: have, failed: false }
    try {
      const { error } = await supabase.functions.invoke('fetch-series-issues', { body: { issueId: id } })
      if (error) {
        console.warn('on-demand issue credit fetch failed', error)
        return { rows: have, failed: true }
      }
    } catch (e) {
      console.warn('on-demand issue credit fetch failed', e)
      return { rows: have, failed: true }
    }
    return { rows: await db.getIssueCredits(id), failed: false }
  }, [id])

  const [showAllCovers, setShowAllCovers] = useState(false)
  const prog = useProgress(user?.id ?? null, id ? [id] : [])

  if (issue.loading) {
    return <div className="px-4 py-6 lg:px-8"><div className="skeleton h-40 rounded-2xl" /></div>
  }
  if (issue.error) return <ErrorBox error={issue.error} retry={issue.reload} />
  if (!issue.data) return <Empty title="Issue not found" />

  const i = issue.data
  const done = prog.isDone(id)
  const creditGroups = groupCredits(credits.data?.rows ?? [])

  return (
    <div className="animate-rise mx-auto max-w-5xl px-4 pb-12 pt-5 md:px-6 lg:px-8">
      <button
        type="button" onClick={() => nav(-1)} aria-label="Back"
        className="focusable -ml-1 mb-3 grid h-9 w-9 place-items-center rounded-full text-ink-2 hover:bg-white/[0.07] md:hidden"
      >
        <ChevronLeft />
      </button>

      <div className="grid grid-cols-[minmax(90px,30%)_minmax(0,1fr)] items-center gap-x-4 gap-y-5 border-y border-line bg-elev/50 p-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-x-6 sm:p-5 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <div className="self-start sm:row-span-2">
          <Cover
            src={i.cover_url as string | null}
            title={`${i.series_name ?? ''} ${i.number ?? ''}`}
            slug={id} eager className="journey-artwork !rounded-lg"
          />
        </div>
        <div className="min-w-0 sm:self-end">
          {i.series_slug ? (
            <Link
              to={`/series/${i.series_slug as string}`}
              className="focusable text-[13px] font-semibold text-accent hover:underline"
            >
              {i.series_name as string}
            </Link>
          ) : null}
          <h1 className="mt-1 text-2xl font-extrabold leading-tight tracking-tight sm:text-4xl">
            {i.number ? `Issue #${i.number as string}` : 'Issue number unknown'}
          </h1>
          {i.issue_title ? (
            <p className="mt-1 text-[14px] text-ink-2">{i.issue_title as string}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-2">
            {i.the_date ? (
              <span>{fmtDate(i.the_date as string, (i.date_precision ?? 'unknown') as DatePrecision)}</span>
            ) : null}
            {i.page_count ? <span>{i.page_count as number} pages</span> : null}
          </div>
        </div>

        <div className="col-span-2 flex flex-wrap gap-2 sm:col-start-2 sm:col-span-1 sm:self-start">
          <Button
            variant={done ? 'secondary' : 'primary'}
            onClick={async () => {
              if (!user) { nav('/signin', { state: { from: `/issue/${id}` } }); return }
              try { await prog.toggle(id) } catch { toast.push('Could not save', 'err') }
            }}
          >
            <CheckIcon className="h-4 w-4" />
            {done ? 'Read' : 'Mark as read'}
          </Button>
        </div>
      </div>

      <section className="mt-7 max-w-2xl">
        <h2 className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-ink-3">Credits</h2>
        {credits.loading ? (
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: 4 }).map((_, n) => (
              <div key={n} className="skeleton h-[30px] w-28 rounded-full" />
            ))}
          </div>
        ) : creditGroups.length ? (
          <div className="flex flex-col gap-2.5">
            {creditGroups.map((g) => {
              const collapsed =
                g.role === 'cover_artist' && !showAllCovers && g.people.length > COVER_PREVIEW
              const people = collapsed ? g.people.slice(0, COVER_PREVIEW) : g.people
              return (
                <div key={g.role} className="flex flex-wrap gap-x-2 gap-y-1.5 sm:flex-nowrap">
                  <span className="w-full shrink-0 text-[12px] text-ink-3 sm:w-28 sm:pt-[7px]">
                    {roleLabel(g.role, g.people.length)}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {people.map((p) => (
                      <Link
                        key={p.slug} to={`/explore?creator=${p.slug}`}
                        className="focusable rounded-full border border-line-hi bg-surface px-3 py-1.5 text-[12.5px] text-ink-2 hover:bg-surface-hi hover:text-ink"
                      >
                        {p.name}
                      </Link>
                    ))}
                    {collapsed ? (
                      <button
                        type="button" onClick={() => setShowAllCovers(true)}
                        className="focusable rounded-full border border-line-hi px-3 py-1.5 text-[12.5px] text-ink-3 hover:bg-surface-hi hover:text-ink"
                      >
                        +{g.people.length - COVER_PREVIEW} more
                      </button>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        ) : credits.data?.failed ? (
          <Unknown>Credits could not be loaded right now.</Unknown>
        ) : (
          <Unknown>No credits recorded.</Unknown>
        )}
      </section>

      <Link to="/import" className="focusable mt-5 flex min-h-16 items-center gap-3 rounded-lg border border-line px-4 py-3 hover:bg-surface">
        <ListIcon className="h-5 w-5 shrink-0 text-accent" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">Create a reading order</span>
          <span className="block text-xs text-ink-2">Paste a list of comics to build a journey or playlist.</span>
        </span>
        <ChevronIcon className="h-4 w-4 shrink-0 text-ink-3" />
      </Link>

      {cites.data?.length ? <section className="mt-7 max-w-2xl">
        <h2 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-3">Sources</h2>
          <ul className="flex flex-col gap-1.5">
            {cites.data.map((c, n) => (
              <li key={n} className="text-[12.5px] text-ink-3">
                {c.url ? (
                  <a href={c.url} target="_blank" rel="noreferrer noopener"
                     className="text-ink-2 underline underline-offset-2 hover:text-ink">
                    {c.source_name}
                  </a>
                ) : c.source_name}
              </li>
            ))}
          </ul>
      </section> : null}
    </div>
  )
}

/* -------------------------------- Credits -------------------------------- */

type CreditRow = { role: string; creators: { slug: string; name: string } | null }

/** How many cover artists to show before collapsing; a single issue often has ten. */
const COVER_PREVIEW = 3

/**
 * Reading order of roles: who wrote and drew this comes first, because that is
 * the question the section answers. Cover artists go last -- there are usually
 * many of them and they are the least load-bearing credit on the page.
 */
const ROLE_ORDER = [
  'writer', 'author', 'artist', 'penciller', 'inker', 'colorist',
  'letterer', 'translator', 'narrator', 'editor', 'cover_artist',
]

const ROLE_LABEL: Record<string, [string, string]> = {
  writer: ['Writer', 'Writers'],
  author: ['Author', 'Authors'],
  artist: ['Artist', 'Artists'],
  penciller: ['Penciller', 'Pencillers'],
  inker: ['Inker', 'Inkers'],
  colorist: ['Colorist', 'Colorists'],
  letterer: ['Letterer', 'Letterers'],
  translator: ['Translator', 'Translators'],
  narrator: ['Narrator', 'Narrators'],
  editor: ['Editor', 'Editors'],
  cover_artist: ['Cover artist', 'Cover artists'],
}

function roleLabel(role: string, n: number): string {
  const pair = ROLE_LABEL[role]
  if (pair) return n === 1 ? pair[0] : pair[1]
  const plain = role.replace(/_/g, ' ')
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}

function groupCredits(rows: CreditRow[]): { role: string; people: { slug: string; name: string }[] }[] {
  const by = new Map<string, { slug: string; name: string }[]>()
  for (const r of rows) {
    if (!r.creators) continue
    const g = by.get(r.role)
    if (g) g.push(r.creators)
    else by.set(r.role, [r.creators])
  }
  const rank = (role: string) => {
    const n = ROLE_ORDER.indexOf(role)
    return n < 0 ? ROLE_ORDER.length : n
  }
  return [...by.entries()]
    .map(([role, people]) => ({
      role,
      people: people.slice().sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => rank(a.role) - rank(b.role))
}
