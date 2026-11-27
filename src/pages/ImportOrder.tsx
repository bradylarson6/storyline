import { PageBack } from '@/components/PageBack'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { listFolders } from '@/lib/db'
import { useAuth } from '@/hooks/useAuth'
import { Button, ErrorBox, Tag, Unknown } from '@/components/ui'
import { CheckIcon } from '@/components/Icons'
import {
  matchEntries, resolveIssues, buildPlaylist, buildJourney, CONFIDENT,
  type MatchedEntry,
} from '@/lib/importOrder'
import { plural } from '@/lib/format'

const SAMPLE = `Star Wars: Vader Down #1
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
  const [target, setTarget] = useState<'journey' | 'playlist'>(folderId || params.get('target') === 'playlist' ? 'playlist' : 'journey')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function doMatch() {
    setBusy(true); setError(null)
    try {
      const matched = await matchEntries(text)
      const resolved = await Promise.all(matched.map(resolveIssues))
      setRows(resolved)
      setStage('review')
      if (!name.trim()) setName('Imported reading order')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  async function choose(i: number, chosen: number | null) {
    const next = [...rows]
    next[i] = { ...next[i], chosen }
    next[i] = await resolveIssues(next[i])
    setRows(next)
  }

  async function save() {
    if (!user || (folderId && !folder)) return
    setBusy(true); setStage('saving'); setError(null)
    try {
      if (target === 'journey' && !folderId) {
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

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-6 lg:px-8">
      <PageBack fallback={folderId ? `/library?folder=${encodeURIComponent(folderId)}` : '/journeys'} className="mb-2" />
      <h1 className="text-3xl font-bold">Import a reading order</h1>
      <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink-2">
        Paste a list from anywhere. Each line is matched against the catalog, and
        anything uncertain is shown for you to confirm. Nothing is guessed.
      </p>
      <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink-2">
        Save it as a journey for a guided reading order, or as a playlist to keep it in your Library.
      </p>

      {folder ? (
        <p className="mt-2 text-sm text-ink-2">Saving in <Link to={`/library?folder=${encodeURIComponent(folder.id)}`} className="focusable font-semibold text-ink underline">{folder.name}</Link>.</p>
      ) : folderId && !folders.loading ? (
        <ErrorBox error="This folder is unavailable. Choose a folder from your Library." />
      ) : null}
      {error && <div className="mt-4"><ErrorBox error={error} /></div>}

      {stage === 'paste' && (
        <div className="mt-6 space-y-4">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={12}
            spellCheck={false}
            placeholder={SAMPLE}
            className="focusable w-full resize-y rounded-xl border border-line bg-surface p-4 font-mono text-[13px] leading-relaxed text-ink placeholder:text-ink-3"
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={doMatch} disabled={!text.trim() || busy}>
              {busy ? 'Matching…' : 'Match against catalog'}
            </Button>
            <button
              type="button"
              onClick={() => setText(SAMPLE)}
              className="focusable text-sm text-ink-2 underline underline-offset-4 hover:text-ink"
            >
              Use the Vader Down crossover as an example
            </button>
          </div>
        </div>
      )}

      {(stage === 'review' || stage === 'saving') && (
        <div className="mt-6">
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
            <Tag>{plural(usable.length, 'line')} matched</Tag>
            <Tag>{plural(totalIssues, 'issue')} resolved</Tag>
            {rows.length - usable.length > 0 && (
              <Tag className="!text-accent">{rows.length - usable.length} skipped</Tag>
            )}
            {missing > 0 && <Tag className="!text-accent">{missing} not in catalog</Tag>}
          </div>

          <ul className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line">
            {rows.map((r, i) => {
              const picked = r.chosen !== null ? r.candidates[r.chosen] : null
              const weak = picked != null && picked.score < CONFIDENT
              return (
                <li key={i} className="bg-surface/60 p-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 w-6 shrink-0 text-right text-xs tabular-nums text-ink-3">
                      {r.seq}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-xs text-ink-3">{r.raw}</p>

                      {r.problem ? (
                        <p className="mt-1 text-sm text-accent">{r.problem}</p>
                      ) : r.candidates.length === 0 ? (
                        <p className="mt-1 text-sm text-accent">
                          No series in the catalog matches “{r.seriesName}”.
                        </p>
                      ) : (
                        <div className="mt-2 space-y-2">
                          <select
                            value={r.chosen ?? -1}
                            onChange={(e) => choose(i, Number(e.target.value) < 0 ? null : Number(e.target.value))}
                            className="focusable w-full rounded-lg border border-line bg-elev px-3 py-2 text-sm text-ink"
                          >
                            <option value={-1}>Skip this line</option>
                            {r.candidates.map((c, ci) => (
                              <option key={c.id} value={ci}>
                                {c.name}{c.volume_year ? ` (${c.volume_year})` : ''}
                                {c.publisher_name ? ` · ${c.publisher_name}` : ''}
                                {c.issue_count ? ` · ${c.issue_count} issues` : ''}
                                {`  —  ${(c.score * 100).toFixed(0)}% match`}
                              </option>
                            ))}
                          </select>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
                            {r.wholeSeries
                              ? <Tag>Whole series</Tag>
                              : <Tag>{plural(r.issueNumbers.length, 'issue')} requested</Tag>}
                            {picked && r.resolvedIssueIds.length > 0 && (
                              <span className="inline-flex items-center gap-1 text-progress">
                                <CheckIcon className="h-3.5 w-3.5" />
                                {plural(r.resolvedIssueIds.length, 'issue')} found
                              </span>
                            )}
                            {picked && r.resolvedIssueIds.length === 0 && (
                              <Unknown>No issues loaded for this series yet</Unknown>
                            )}
                            {r.missingIssueNumbers.length > 0 && (
                              <span className="text-accent">
                                missing #{r.missingIssueNumbers.slice(0, 6).join(', #')}
                                {r.missingIssueNumbers.length > 6 ? '…' : ''}
                              </span>
                            )}
                            {weak && <span className="text-accent">Low confidence — please check</span>}
                            {r.ambiguous && r.chosen === null && (
                              <span className="text-accent">
                                Several volumes match this name equally well — pick the right one
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={target === 'journey' ? 'Journey name' : 'Playlist name'}
              className="focusable min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-3"
            />
            {folderId ? <Tag>Playlist</Tag> : <select
              aria-label="Save as" value={target}
              onChange={(e) => setTarget(e.target.value as 'journey' | 'playlist')}
              className="focusable rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink"
            >
              <option value="journey">as a journey</option>
              <option value="playlist">as a playlist</option>
            </select>}
            <Button onClick={save} disabled={busy || usable.length === 0 || !user || Boolean(folderId && !folder)}>
              {stage === 'saving' ? 'Saving…' : target === 'journey' && !folderId ? 'Create journey' : 'Create playlist'}
            </Button>
            <button
              type="button"
              onClick={() => setStage('paste')}
              className="focusable text-sm text-ink-2 underline underline-offset-4 hover:text-ink"
            >
              Back
            </button>
          </div>
          {!user && (
            <p className="mt-3 text-sm text-ink-2">Sign in to save this.</p>
          )}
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
