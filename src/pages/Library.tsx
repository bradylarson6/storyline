import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAsync, useLocal } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import * as db from '@/lib/db'
import { Button, Cover, Empty, ErrorBox, Sheet, Tag, useToast, IconButton } from '@/components/ui'
import { PlusIcon, FolderIcon, ChevronIcon, SparkIcon, ListIcon, RouteIcon } from '@/components/Icons'
import { SAMPLE_FOLDERS } from '@/lib/libraryPreview'
import type { Folder, PlaylistKind } from '@/types/db'

type Tab = 'playlists' | 'folders' | 'smart' | 'journeys'

function folderPath(id: string | null, folders: Map<string, Folder>) {
  const path: Folder[] = []
  const seen = new Set<string>()
  let folder = id ? folders.get(id) : undefined
  while (folder && !seen.has(folder.id)) {
    seen.add(folder.id)
    path.unshift(folder)
    folder = folder.parent_id ? folders.get(folder.parent_id) : undefined
  }
  return path
}

function libraryFolder(id: string | null, preview: boolean) {
  const base = preview ? '/library-preview' : '/library'
  return id ? `${base}?folder=${encodeURIComponent(id)}` : base
}

function LibraryThumbnail({ cover, title, id, Icon }: {
  cover?: string | null; title: string; id: string; Icon: typeof FolderIcon
}) {
  return (
    <span aria-hidden="true" className="grid h-12 w-9 shrink-0 place-items-center overflow-hidden rounded-md border border-line-hi bg-surface">
      {cover ? (
        <Cover src={cover} title={title} slug={id} className="!h-full !w-full !rounded-none" />
      ) : (
        <Icon className="h-[18px] w-[18px] text-ink-3" />
      )}
    </span>
  )
}

const previewFolderArt: Record<string, string> = {
  'star-wars': 'star-wars-2015-flagship',
  vader: 'essential-darth-vader',
  crossovers: 'essential-darth-vader',
}

export default function Library({ preview = false }: { preview?: boolean }) {
  const { user } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [tab, setTab] = useLocal<Tab>('sl.libTab', 'folders')
  const [params, setParams] = useSearchParams()
  const folderId = params.get('folder')
  const activeTab = preview || folderId ? 'folders' : params.get('view') === 'journeys' ? 'journeys' : tab
  const [newOpen, setNewOpen] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<PlaylistKind>('manual')
  const [folderOpen, setFolderOpen] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [creating, setCreating] = useState(false)
  const [journeyOpen, setJourneyOpen] = useState(false)
  const [selectedJourney, setSelectedJourney] = useState('')
  const [previewFolders, setPreviewFolders] = useLocal('sl.previewFolders', SAMPLE_FOLDERS)
  const [previewJourneys, setPreviewJourneys] = useLocal<db.FolderJourney[]>('sl.previewFolderJourneys', [])

  const folders = useAsync(() => preview ? Promise.resolve(previewFolders) : db.listFolders(), [preview, previewFolders, user?.id])
  const playlists = useAsync(() => preview ? Promise.resolve([]) : db.listPlaylists(), [preview, user?.id])
  const links = useAsync(() => {
    if (!folderId) return Promise.resolve([])
    return preview ? Promise.resolve(previewJourneys.filter((link) => link.folder_id === folderId)) : db.listFolderJourneys(folderId)
  }, [folderId, preview, previewJourneys, user?.id])
  const journeys = useAsync(async () => {
    if (!folderId && !preview && activeTab !== 'journeys') return []
    const all = await db.listJourneys()
    return preview ? all.filter((journey) => !journey.user_id) : all
  }, [Boolean(folderId), activeTab === 'journeys', preview, user?.id])
  const saved = useAsync(() => user && activeTab === 'journeys' ? db.listUserJourneys() : Promise.resolve([]), [user?.id, activeTab])
  const savedIds = new Set((saved.data ?? []).map((row) => row.journey_id))
  const libraryJourneys = (journeys.data ?? []).filter((journey) => savedIds.has(journey.id) || journey.user_id === user?.id)
  const linkedJourneys = new Set((links.data ?? []).filter((link) => link.folder_id === folderId).map((link) => link.journey_id))
  const folderJourneys = (journeys.data ?? []).filter((journey) => linkedJourneys.has(journey.id))
  const availableJourneys = (journeys.data ?? []).filter((journey) => !linkedJourneys.has(journey.id))

  const byFolder = useMemo(() => {
    const m = new Map<string | null, typeof playlists.data>()
    for (const p of playlists.data ?? []) {
      const k = p.folder_id
      m.set(k, [...(m.get(k) ?? []), p])
    }
    return m
  }, [playlists.data])

  const folderMap = useMemo(() => new Map((folders.data ?? []).map((folder) => [folder.id, folder])), [folders.data])
  const currentFolder = folderId ? folderMap.get(folderId) : undefined
  const path = folderPath(currentFolder?.id ?? null, folderMap)
  const visibleFolders = (folders.data ?? []).filter((folder) =>
    currentFolder ? folder.parent_id === currentFolder.id : !folder.parent_id || !folderMap.has(folder.parent_id),
  )

  const shown = useMemo(() => {
    const all = playlists.data ?? []
    if (activeTab === 'smart') return all.filter((p) => p.kind !== 'manual')
    return all
  }, [playlists.data, activeTab])

  async function create() {
    if (!user || !name.trim() || creating) return
    if (kind !== 'manual') {
      navigate('/explore', { state: { playlistSetup: { name: name.trim(), kind, folderId: currentFolder?.id ?? null } } })
      return
    }
    setCreating(true)
    try {
      const pl = await db.createPlaylist(user.id, name.trim(), kind, currentFolder?.id ?? null)
      setNewOpen(false); setName(''); playlists.reload()
      toast.push(`Created “${pl.name}”`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not create', 'err')
    } finally { setCreating(false) }
  }

  async function createFolder() {
    if ((!user && !preview) || !folderName.trim() || creating) return
    setCreating(true)
    try {
      const folder = preview
        ? { id: crypto.randomUUID(), user_id: 'preview', name: folderName.trim(), parent_id: currentFolder?.id ?? null, position: previewFolders.length, created_at: '' }
        : await db.createFolder(user!.id, folderName.trim(), currentFolder?.id ?? null)
      if (preview) setPreviewFolders([...previewFolders, folder])
      folders.setData([...(folders.data ?? []), folder])
      setFolderOpen(false); setFolderName(''); folders.reload()
      setParams({ folder: folder.id })
      toast.push('Folder created')
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not create', 'err')
    } finally { setCreating(false) }
  }

  async function changeJourney(journeyId: string, remove = false) {
    if (!currentFolder || !journeyId || creating || (!user && !preview)) return
    const folder = currentFolder.id
    setCreating(true)
    try {
      if (preview) {
        setPreviewJourneys(remove
          ? previewJourneys.filter((link) => link.folder_id !== folder || link.journey_id !== journeyId)
          : [...previewJourneys, { folder_id: folder, journey_id: journeyId }])
      } else {
        if (remove) await db.removeFolderJourney(folder, journeyId)
        else await db.addFolderJourney(folder, journeyId)
        links.reload()
      }
      setJourneyOpen(false)
      setSelectedJourney('')
      toast.push(remove ? 'Journey removed from folder' : 'Journey added to folder')
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not update the folder', 'err')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="animate-rise px-4 pt-5 md:px-6 lg:px-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-[26px] font-extrabold tracking-tight">{preview ? 'Library preview' : 'Library'}</h1>
        {!preview ? <div className="flex items-center gap-2">
          <Link to="/history" className="focusable inline-flex min-h-10 items-center px-2 text-sm font-semibold text-ink-2 hover:text-ink">Read history</Link>
          <IconButton label="New playlist" onClick={() => setNewOpen(true)}>
          <PlusIcon />
          </IconButton>
        </div> : null}
      </div>

      {preview ? <p className="mt-2 text-sm text-ink-2">Try folders and journeys with sample data. Changes stay in this browser.</p> : null}
      {!preview ? <div className="mt-4 flex flex-wrap gap-2">
        {([['playlists', 'Playlists'], ['folders', 'Folders'], ['journeys', 'Journeys'], ['smart', 'Smart']] as const).map(
          ([id, label]) => (
            <button
              key={id} type="button" aria-pressed={activeTab === id} onClick={() => { setTab(id); setParams({}) }}
              className={`focusable min-h-[38px] rounded-full border px-4 text-[13px] font-semibold transition-colors ${
                activeTab === id
                  ? 'border-accent bg-accent text-white'
                  : 'border-line-hi bg-surface text-ink-2 hover:bg-surface-hi'
              }`}
            >
              {label}
            </button>
          ),
        )}
      </div> : null}

      {playlists.error ? <ErrorBox error={playlists.error} retry={playlists.reload} /> : null}

      <div className="mt-5 pb-10">
        {activeTab === 'folders' ? (
          <>
            <nav aria-label="Folder path" className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              <Link to={libraryFolder(null, preview)} className="focusable text-ink-2 hover:text-ink" onClick={() => { if (!preview) setTab('folders') }}>Folders</Link>
              {path.map((folder) => (
                <span key={folder.id} className="inline-flex min-w-0 items-center gap-2">
                  <ChevronIcon className="h-3 w-3 shrink-0 text-ink-3" />
                  {folder.id === currentFolder?.id ? <span aria-current="page" className="break-all font-semibold">{folder.name}</span> : (
                    <Link to={libraryFolder(folder.id, preview)} className="focusable break-all text-ink-2 hover:text-ink">{folder.name}</Link>
                  )}
                </span>
              ))}
            </nav>
            {folders.error ? <ErrorBox error={folders.error} retry={folders.reload} /> : folders.loading && !folders.data ? (
              <p className="text-sm text-ink-2" role="status">Loading folders…</p>
            ) : folderId && !currentFolder ? (
              <Empty title="Folder not found" body="Choose Folders above to return to your Library." />
            ) : (
              <>
                <div className="mb-4 flex flex-wrap gap-2">
                  <Button onClick={() => setFolderOpen(true)}><PlusIcon className="h-4 w-4" />New folder</Button>
                  {currentFolder ? <Button onClick={() => { setSelectedJourney(''); setJourneyOpen(true) }}>
                    <RouteIcon className="h-4 w-4" /> Add journey
                  </Button> : null}
                  {!preview ? <Link to={currentFolder ? `/import?folder=${encodeURIComponent(currentFolder.id)}` : '/import?target=playlist'}
                    className="focusable inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-semibold text-white">
                    <PlusIcon className="h-4 w-4" /> Create reading order
                  </Link> : null}
                </div>
                {links.error ? <ErrorBox error={links.error} retry={links.reload} /> : null}
                {playlists.loading && !playlists.data && !visibleFolders.length ? (
                  <p className="text-sm text-ink-2" role="status">Loading reading orders…</p>
                ) : !visibleFolders.length && !folderJourneys.length && !(byFolder.get(currentFolder?.id ?? null)?.length) ? (
                  <Empty icon={<FolderIcon className="h-7 w-7" />} title={currentFolder ? 'This folder is empty' : 'Start organizing your Library'}
                    body="Create a folder to group reading orders, or create a reading order here." />
                ) : (
                  <ul className="divide-y divide-line border-y border-line">
                    {visibleFolders.map((folder) => (
                      <li key={folder.id}>
                        <Link to={libraryFolder(folder.id, preview)} className="focusable flex min-h-16 items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface">
                          <LibraryThumbnail title={folder.name} id={folder.id} Icon={FolderIcon}
                            cover={byFolder.get(folder.id)?.find((item) => item.cover_url)?.cover_url
                              ?? (preview ? journeys.data?.find((item) => item.slug === previewFolderArt[folder.id])?.cover_url : null)} />
                          <span className="min-w-0 flex-1 break-words text-sm font-semibold">{folder.name}</span>
                          <ChevronIcon className="h-4 w-4 shrink-0 text-ink-3" />
                        </Link>
                      </li>
                    ))}
                    {folderJourneys.map((journey) => (
                      <li key={journey.id} className="flex items-center gap-1">
                        <Link to={`/journeys/${journey.slug}`} className="focusable flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface">
                          <LibraryThumbnail title={journey.title} id={journey.id} Icon={RouteIcon} cover={journey.cover_url} />
                          <span className="min-w-0 flex-1 break-words text-sm font-semibold">{journey.title}</span>
                          <Tag>Journey</Tag>
                        </Link>
                        <Button size="sm" variant="ghost" busy={creating} onClick={() => changeJourney(journey.id, true)}>Remove</Button>
                      </li>
                    ))}
                    {(byFolder.get(currentFolder?.id ?? null) ?? []).map((playlist) => (
                      <li key={playlist.id}>
                        <Link to={`/playlist/${playlist.id}`} className="focusable flex min-h-16 items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface">
                          <LibraryThumbnail title={playlist.name} id={playlist.id} Icon={ListIcon} cover={playlist.cover_url} />
                          <span className="min-w-0 flex-1 break-words text-sm font-semibold">{playlist.name}</span>
                          <ChevronIcon className="h-4 w-4 shrink-0 text-ink-3" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        ) : activeTab === 'journeys' ? (
          journeys.error ? <ErrorBox error={journeys.error} retry={journeys.reload} /> : journeys.loading || saved.loading ? (
            <p role="status" className="text-sm text-ink-2">Loading your journeys…</p>
          ) : libraryJourneys.length ? (
            <ul className="divide-y divide-line border-y border-line">
              {libraryJourneys.map((journey) => (
                <li key={journey.id}>
                  <Link to={`/journeys/${journey.slug}`} className="focusable flex min-h-16 items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface">
                    <LibraryThumbnail cover={journey.cover_url} title={journey.title} id={journey.id} Icon={RouteIcon} />
                    <span className="min-w-0 flex-1 text-sm font-semibold">{journey.title}</span>
                    <ChevronIcon className="h-4 w-4 shrink-0 text-ink-3" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : <Empty title="No Library journeys yet" body="Open a journey and choose Add to Library."
            action={<Link to="/journeys" className="focusable text-sm font-semibold text-accent underline">Browse journeys</Link>} />
        ) : shown.length === 0 ? (
          <Empty
            icon={<ListIcon className="h-7 w-7" />}
            title={activeTab === 'smart' ? 'No smart playlists' : 'Your library is empty'}
            body={
              activeTab === 'smart'
                ? 'Smart playlists fill themselves from rules. Build one from a filter in Explore, or create one here.'
                : 'Add a series from its page, or create a playlist and fill it as you go.'
            }
            action={<Button variant="primary" onClick={() => setNewOpen(true)}>New playlist</Button>}
          />
        ) : (
          <div className="flex flex-col gap-1">
            {shown.map((p) => (
              <Link
                key={p.id} to={`/playlist/${p.id}`}
                className="focusable flex min-h-[60px] items-center gap-3 rounded-xl border border-line bg-elev px-3.5 py-3 hover:bg-surface"
              >
                <LibraryThumbnail title={p.name} id={p.id} cover={p.cover_url} Icon={p.kind === 'manual' ? ListIcon : SparkIcon} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14.5px] font-semibold">{p.name}</p>
                  {p.description ? (
                    <p className="truncate text-[12px] text-ink-3">{p.description}</p>
                  ) : null}
                </div>
                {p.kind !== 'manual' ? <Tag>{p.kind}</Tag> : null}
                <ChevronIcon className="h-4 w-4 shrink-0 text-ink-3" />
              </Link>
            ))}
          </div>
        )}
      </div>

      <Sheet open={journeyOpen} onClose={() => setJourneyOpen(false)}
        title={`Add journey to ${currentFolder?.name ?? 'folder'}`}
        footer={<Button variant="primary" busy={creating} disabled={!selectedJourney || Boolean(links.error)}
          onClick={() => changeJourney(selectedJourney)}>Add journey</Button>}>
        {journeys.error ? <ErrorBox error={journeys.error} retry={journeys.reload} /> : journeys.loading ? (
          <p role="status" className="text-sm text-ink-2">Loading journeys…</p>
        ) : availableJourneys.length ? (
          <label className="grid gap-2 text-sm">
            Journey
            <select value={selectedJourney} onChange={(event) => setSelectedJourney(event.target.value)}
              className="focusable min-h-11 w-full rounded-lg border border-line-hi bg-surface px-3">
              <option value="">Choose a journey</option>
              {availableJourneys.map((journey) => <option key={journey.id} value={journey.id}>{journey.title}</option>)}
            </select>
          </label>
        ) : <p className="text-sm text-ink-2">All available journeys are already in this folder.</p>}
      </Sheet>

      <Sheet
        open={newOpen} onClose={() => setNewOpen(false)} title={currentFolder ? `New playlist in ${currentFolder.name}` : "New playlist"}
        footer={
          <>
            <Button onClick={() => setNewOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={create} busy={creating} disabled={!name.trim()}>{kind === 'manual' ? 'Create' : 'Choose filters'}</Button>
          </>
        }
      >
        <input
          value={name} onChange={(e) => setName(e.target.value)} autoFocus
          placeholder="Playlist name"
          className="focusable h-11 w-full rounded-xl border border-line-hi bg-surface px-3 text-[15px] text-ink placeholder:text-ink-3"
        />
        <div className="mt-4 flex flex-col gap-2">
          {([
            ['manual', 'Manual', 'You choose every issue and their order.'],
            ['smart', 'Smart', 'Filled by rules, re-run against the database each time.'],
            ['hybrid', 'Hybrid', 'Your manual picks first, then anything the rules match.'],
          ] as const).map(([k, label, hint]) => (
            <button
              key={k} type="button" onClick={() => setKind(k)}
              className={`focusable rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                kind === k ? 'border-accent/60 bg-accent/10' : 'border-line-hi bg-surface'
              }`}
            >
              <span className="block text-[13.5px] font-bold">{label}</span>
              <span className="mt-0.5 block text-[12px] leading-snug text-ink-3">{hint}</span>
            </button>
          ))}
        </div>
      </Sheet>

      <Sheet
        open={folderOpen} onClose={() => setFolderOpen(false)} title={currentFolder ? `New folder in ${currentFolder.name}` : "New folder"}
        footer={
          <>
            <Button onClick={() => setFolderOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={createFolder} busy={creating} disabled={!folderName.trim()}>Create</Button>
          </>
        }
      >
        <input
          value={folderName} onChange={(e) => setFolderName(e.target.value)} autoFocus
          aria-label="Folder name"
          placeholder={currentFolder ? "e.g. Vader" : "e.g. Star Wars"}
          className="focusable h-11 w-full rounded-xl border border-line-hi bg-surface px-3 text-[15px] text-ink placeholder:text-ink-3"
        />
      </Sheet>
    </div>
  )
}
