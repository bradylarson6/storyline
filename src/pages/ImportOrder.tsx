import { PageBack } from '@/components/PageBack'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { listFolders } from '@/lib/db'
import { useAuth } from '@/hooks/useAuth'
import { Button, ErrorBox, Tag, Unknown } from '@/components/ui'
import { CheckIcon, ChevronDown, RouteIcon } from '@/components/Icons'
import {
  matchEntries, resolveIssues, buildPlaylist, buildJourney, CONFIDENT,
  type MatchedEntry,
} from '@/lib/importOrder'
import {
  matchPlaylistImport, buildPlaylistWithJourneys, draftTotals, isPlaylistShaped,
  type PlaylistDraft,
} from '@/lib/importPlaylist'
import { plural } from '@/lib/format'

const SAMPLE_PLAYLIST = `# Essential Spider-Man

## Kraven's Last Hunt

Web of Spider-Man (1985) #31
The Amazing Spider-Man (1963) #293

## Spider-Man: Life Story

Spider-Man: Life Story (2019) #1-6`

const SAMPLE_CROSSOVER = `Star Wars: Vader Down #1
Darth Vader (2015) #13
Star Wars (2015) #13
Darth Vader (2015) #14
Star Wars (2015) #14
Darth Vader (2015) #15`

type Stage = 'paste' | 'review' | 'saving'

export default function ImportOrder() {
  const { user } = useAuth()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const folderId = params.get('folder')
  const folders = useAsync(() => folderId ? listFolders() : Promise.resolve([]), [folderId, user?.id])
  const folder = folders.data?.find((item) => item.id === folderId && item.user_id === user?.id)
  const [stage, setStage] = useState<Stage>('paste')
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [rows, setRows] = useState<MatchedEntry[]>([])
  const [draft, setDraft] = useState<PlaylistDraft | null>(null)
  const [target, setTarget] = useState<'journey' | 'playlist'>(folderId || params.get('target') === 'playlist' ? 'playlist' : 'journey')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<{ done: number; total: number } | null>(null)

  async function doMatch() {
    setBusy(true); setError(null); setStep(null)
    try {
      // One pass decides the shape. A paste with named sections becomes a
      // playlist of journeys; anything else is the single reading order the
      // importer has always produced.
      const { doc, draft: parsed } = await matchPlaylistImport(
        text, (done, total) => setStep({ done, total }),
      )
      if (isPlaylistShaped(doc)) {
        setDraft(parsed)
        setRows([])
        if (!name.trim()) setName(doc.playlistName ?? 'Imported playlist')
      } else {
        const matched = await matchEntries(text)
        const resolved = await Promise.all(matched.map(resolveIssues))
        setDraft(null)
        setRows(resolved)
        if (!name.trim()) setName('Imported reading order')
      }
      setStage('review')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false); setStep(null) }
  }

  async function choose(i: number, chosen: number | null) {
    const next = [...rows]
    next[i] = await resolveIssues({ ...next[i], chosen })
    setRows(next)
  }

  async function chooseInJourney(key: string, i: number, chosen: number | null) {
    if (!draft) return
    const journeys = [...draft.journeys]
    const at = journeys.findIndex((j) => j.key === key)
    if (at < 0) return
    const nextRows = [...journeys[at].rows]
    nextRows[i] = await resolveIssues({ ...nextRows[i], chosen })
    journeys[at] = { ...journeys[at], rows: nextRows }
    setDraft({ ...draft, journeys })
  }

  function renameJourney(key: string, title: string) {
    if (!draft) return
    setDraft({
      ...draft,
      journeys: draft.journeys.map((j) => (j.key === key ? { ...j, title } : j)),
    })
  }

  function dropJourney(key: string) {
    if (!draft) return
    setDraft({ ...draft, journeys: draft.journeys.filter((j) => j.key !== key) })
  }

  async function save() {
    if (!user || (folderId && !folder)) return
    setBusy(true); setStage('saving'); setError(null)
    try {
      if (draft) {
        const result = await buildPlaylistWithJourneys(
          name.trim() || 'Imported playlist', draft, folder?.id ?? null,
        )
        nav(`/playlist/${result.playlistId}`)
      } else if (target === 'journey' && !folderId) {
        const r = await buildJourney(user.id, name.trim() || 'Imported reading order', rows)
        nav(`/journeys/${r.journeySlug}`)
      } else {
        const r = await buildPlaylist(user.id, name.trim() || 'Imported reading order', rows, null, folder?.id ?? null)
        nav(`/playlist/${r.playlistId}`)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStage('review')
    } finally { setBusy(false) }
  }

  const usable = rows.filter((r) => r.chosen !== null)
  const totalIssues = usable.reduce((n, r) => n + r.resolvedIssueIds.length, 0)
  const missing = rows.reduce((n, r) => n + r.missingIssueNumbers.length, 0)
  const totals = draft ? draftTotals(draft) : null
  const canSave = draft ? totals!.issues > 0 || totals!.matched > 0 : usable.length > 0

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-5 md:px-6 md:py-6 lg:px-8">
      <PageBack fallback={folderId ? `/library?folder=${encodeURIComponent(folderId)}` : '/journeys'} className="mb-2" />
      <h1 className="text-[26px] font-bold tracking-tight sm:text-3xl">Import a reading order</h1>
      <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink-2">
        Paste a list from anywhere. Headings become journeys and the lines under them
        become their issues, matched against the catalog. Nothing is guessed — anything
        uncertain is shown for you to confirm.
      </p>

      {folder ? (
        <p className="mt-2 text-sm text-ink-2">Saving in <Link to={`/library?folder=${encodeURIComponent(folder.id)}`} className="focusable font-semibold text-ink underline">{folder.name}</Link>.</p>
      ) : folderId && !folders.loading ? (
        <ErrorBox error="This folder is unavailable. Choose a folder from your Library." />
      ) : null}
      {error && <div className="mt-4"><ErrorBox error={error} /></div>}

      {stage === 'paste' && (
        <div className="mt-5 space-y-4">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={12}
            spellCheck={false}
            placeholder={SAMPLE_PLAYLIST}
            className="focusable w-full resize-y rounded-xl border border-line bg-surface p-3.5 font-mono text-[13px] leading-relaxed text-ink placeholder:text-ink-3 sm:p-4"
          />
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <Button onClick={doMatch} disabled={!text.trim() || busy} variant="primary" size="lg"
              className="w-full sm:w-auto">
              {busy
                ? step ? `Matching journey ${step.done} of ${step.total}…` : 'Matching…'
                : 'Match against catalog'}
            </Button>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <button
                type="button"
                onClick={() => setText(SAMPLE_PLAYLIST)}
                className="focusable min-h-9 text-sm text-ink-2 underline underline-offset-4 hover:text-ink"
              >
                Try a playlist of journeys
              </button>
              <button
                type="button"
                onClick={() => setText(SAMPLE_CROSSOVER)}
                className="focusable min-h-9 text-sm text-ink-2 underline underline-offset-4 hover:text-ink"
              >
                Try the Vader Down crossover
              </button>
            </div>
          </div>
          <p className="max-w-prose text-[12.5px] leading-relaxed text-ink-3">
            A first-level heading names the playlist and second-level headings name the
            journeys inside it. Markdown <code className="text-ink-2">#</code> markers are
            read if they survived the copy; if they did not, blank-line-separated sections
            are read the same way.
          </p>
        </div>
      )}

      {(stage === 'review' || stage === 'saving') && draft && totals && (
        <div className="mt-5">
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
            <Tag>{plural(totals.journeys, 'journey')}</Tag>
            <Tag>{plural(totals.issues, 'issue')} resolved</Tag>
            {totals.skipped > 0 && <Tag className="!text-accent">{totals.skipped} skipped</Tag>}
            {totals.missing > 0 && <Tag className="!text-accent">{totals.missing} not in catalog</Tag>}
            {totals.uncertain > 0 && <Tag className="!text-accent">{totals.uncertain} to check</Tag>}
          </div>

          <div className="mt-4 flex flex-col gap-3">
            {draft.journeys.map((journey) => {
              const matched = journey.rows.filter((r) => r.chosen !== null)
              const issues = matched.reduce((n, r) => n + r.resolvedIssueIds.length, 0)
              const needsLook = journey.rows.filter(
                (r) => r.chosen === null || (r.candidates[r.chosen]?.score ?? 0) < CONFIDENT,
              ).length
              return (
                <JourneyCard
                  key={journey.key}
                  title={journey.title}
                  issues={issues}
                  lines={journey.rows.length}
                  needsLook={needsLook}
                  detected={journey.source}
                  onRename={(value) => renameJourney(journey.key, value)}
                  onDrop={draft.journeys.length > 1 ? () => dropJourney(journey.key) : undefined}
                >
                  <ul className="divide-y divide-line">
                    {journey.rows.map((row, i) => (
                      <EntryRow
                        key={`${journey.key}-${i}`} row={row}
                        onChoose={(chosen) => chooseInJourney(journey.key, i, chosen)}
                      />
                    ))}
                  </ul>
                </JourneyCard>
              )
            })}
          </div>

          <SaveBar
            name={name} onName={setName}
            placeholder="Playlist name"
            label={stage === 'saving' ? 'Saving…' : 'Create playlist'}
            disabled={busy || !canSave || !user || Boolean(folderId && !folder)}
            onSave={save}
            onBack={() => setStage('paste')}
          />
          {!user && <p className="mt-3 text-sm text-ink-2">Sign in to save this.</p>}
          <p className="mt-3 max-w-prose text-xs leading-relaxed text-ink-3">
            Each journey is saved as its own versioned reading order and placed in the
            playlist in this order. They are referenced, not copied, so a journey can later
            sit in another playlist too and an issue you read counts in both.
          </p>
        </div>
      )}

      {(stage === 'review' || stage === 'saving') && !draft && (
        <div className="mt-5">
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
            <Tag>{plural(usable.length, 'line')} matched</Tag>
            <Tag>{plural(totalIssues, 'issue')} resolved</Tag>
            {rows.length - usable.length > 0 && (
              <Tag className="!text-accent">{rows.length - usable.length} skipped</Tag>
            )}
            {missing > 0 && <Tag className="!text-accent">{missing} not in catalog</Tag>}
          </div>

          <ul className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface/60">
            {rows.map((row, i) => (
              <EntryRow key={i} row={row} onChoose={(chosen) => choose(i, chosen)} />
            ))}
          </ul>

          <SaveBar
            name={name} onName={setName}
            placeholder={target === 'journey' ? 'Journey name' : 'Playlist name'}
            label={stage === 'saving' ? 'Saving…' : target === 'journey' && !folderId ? 'Create journey' : 'Create playlist'}
            disabled={busy || !canSave || !user || Boolean(folderId && !folder)}
            onSave={save}
            onBack={() => setStage('paste')}
            extra={folderId ? <Tag>Playlist</Tag> : (
              <select
                aria-label="Save as" value={target}
                onChange={(e) => setTarget(e.target.value as 'journey' | 'playlist')}
                className="focusable h-11 min-w-0 rounded-lg border border-line bg-surface px-3 text-sm text-ink"
              >
                <option value="journey">as a journey</option>
                <option value="playlist">as a playlist</option>
              </select>
            )}
          />
          {!user && <p className="mt-3 text-sm text-ink-2">Sign in to save this.</p>}
          <p className="mt-3 max-w-prose text-xs leading-relaxed text-ink-3">
            A journey keeps an exact reading sequence and is versioned, so revising it
            later will not reorder a sequence you are partway through. A playlist is
            looser and easier to rearrange by hand. Both preserve interleaved
            crossovers exactly as pasted.
          </p>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */

function JourneyCard({
  title, issues, lines, needsLook, detected, onRename, onDrop, children,
}: {
  title: string; issues: number; lines: number; needsLook: number
  detected: 'markdown' | 'layout' | 'loose'
  onRename: (value: string) => void
  onDrop?: () => void
  children: React.ReactNode
}) {
  // Anything the matcher is unsure about is open from the start: the point of
  // the preview is that those rows get looked at.
  const [open, setOpen] = useState(needsLook > 0)

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface/60">
      <div className="flex items-start gap-2 p-3">
        <RouteIcon className="mt-2.5 h-4 w-4 shrink-0 text-ink-3" />
        <div className="min-w-0 flex-1">
          <input
            value={title}
            onChange={(e) => onRename(e.target.value)}
            aria-label="Journey name"
            className="focusable h-11 w-full rounded-lg border border-line bg-elev px-3 text-[14.5px] font-semibold text-ink"
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-3">
            <span>{plural(issues, 'issue')} from {plural(lines, 'line')}</span>
            {needsLook > 0 ? <span className="text-accent">{needsLook} to check</span> : null}
            {detected === 'loose' ? <span>before the first heading</span> : null}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-line px-2 py-1">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="focusable inline-flex min-h-10 flex-1 items-center gap-2 rounded-lg px-2 text-left text-[12.5px] font-semibold text-ink-2 hover:bg-white/[0.04]"
        >
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? '' : '-rotate-90'}`} />
          {open ? 'Hide matches' : 'Show matches'}
        </button>
        {onDrop ? (
          <button
            type="button" onClick={onDrop}
            className="focusable min-h-10 rounded-lg px-3 text-[12.5px] text-ink-3 hover:text-red-200"
          >
            Skip
          </button>
        ) : null}
      </div>
      {open ? children : null}
    </section>
  )
}

function EntryRow({ row, onChoose }: { row: MatchedEntry; onChoose: (chosen: number | null) => void }) {
  const picked = row.chosen !== null ? row.candidates[row.chosen] : null
  const weak = picked != null && picked.score < CONFIDENT

  return (
    <li className="p-3">
      <p className="truncate font-mono text-[11.5px] text-ink-3">{row.raw}</p>

      {row.problem ? (
        <p className="mt-1 text-sm text-accent">{row.problem}</p>
      ) : row.candidates.length === 0 ? (
        <p className="mt-1 text-sm text-accent">
          No series in the catalog matches “{row.seriesName}”.
        </p>
      ) : (
        <div className="mt-2 space-y-2">
          <select
            value={row.chosen ?? -1}
            aria-label={`Series for ${row.raw}`}
            onChange={(e) => onChoose(Number(e.target.value) < 0 ? null : Number(e.target.value))}
            className="focusable h-11 w-full rounded-lg border border-line bg-elev px-3 text-sm text-ink"
          >
            <option value={-1}>Skip this line</option>
            {row.candidates.map((c, ci) => (
              <option key={c.id} value={ci}>
                {c.name}{c.volume_year ? ` (${c.volume_year})` : ''}
                {c.publisher_name ? ` · ${c.publisher_name}` : ''}
                {c.issue_count ? ` · ${c.issue_count} issues` : ''}
                {`  —  ${(c.score * 100).toFixed(0)}% match`}
              </option>
            ))}
          </select>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-ink-2">
            {row.wholeSeries
              ? <Tag>Whole series</Tag>
              : <Tag>{plural(row.issueNumbers.length, 'issue')} requested</Tag>}
            {picked && row.resolvedIssueIds.length > 0 && (
              <span className="inline-flex items-center gap-1 text-progress">
                <CheckIcon className="h-3.5 w-3.5" />
                {plural(row.resolvedIssueIds.length, 'issue')} found
              </span>
            )}
            {picked && row.resolvedIssueIds.length === 0 && (
              <Unknown>No issues loaded for this series yet</Unknown>
            )}
            {row.missingIssueNumbers.length > 0 && (
              <span className="text-accent">
                missing #{row.missingIssueNumbers.slice(0, 6).join(', #')}
                {row.missingIssueNumbers.length > 6 ? '…' : ''}
              </span>
            )}
            {weak && <span className="text-accent">Low confidence — please check</span>}
            {row.ambiguous && row.chosen === null && (
              <span className="text-accent">
                Several volumes match this name equally well — pick the right one
              </span>
            )}
          </div>
        </div>
      )}
    </li>
  )
}

/**
 * The confirm bar. Sticky to the bottom of the viewport on a phone, because a
 * playlist preview is long and hunting for the button at the end of two hundred
 * rows is the whole reason imports get abandoned.
 */
function SaveBar({
  name, onName, placeholder, label, disabled, onSave, onBack, extra,
}: {
  name: string; onName: (v: string) => void; placeholder: string; label: string
  disabled: boolean; onSave: () => void; onBack: () => void; extra?: React.ReactNode
}) {
  return (
    <div className="sticky bottom-[calc(var(--safe-b)+64px)] z-20 -mx-4 mt-5 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur md:bottom-0 md:-mx-6 md:px-6 lg:-mx-8 lg:px-8">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={name}
          onChange={(e) => onName(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="focusable h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-[15px] text-ink placeholder:text-ink-3"
        />
        {extra}
        <Button variant="primary" size="lg" onClick={onSave} disabled={disabled}
          className="w-full sm:w-auto">
          {label}
        </Button>
        <button
          type="button"
          onClick={onBack}
          className="focusable min-h-10 px-1 text-sm text-ink-2 underline underline-offset-4 hover:text-ink"
        >
          Back
        </button>
      </div>
    </div>
  )
}
