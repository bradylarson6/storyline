import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAsync, useLocal } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import * as db from '@/lib/db'
import { Button, Empty, ErrorBox, Sheet, Tag, useToast, IconButton } from '@/components/ui'
import { PlusIcon, FolderIcon, ChevronIcon, SparkIcon, ListIcon } from '@/components/Icons'
import type { Folder, PlaylistKind } from '@/types/db'

type Tab = 'playlists' | 'folders' | 'smart'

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

function libraryFolder(id: string | null) {
  return id ? `/library?folder=${encodeURIComponent(id)}` : '/library'
}

export default function Library() {
  const { user } = useAuth()
  const toast = useToast()
  const [tab, setTab] = useLocal<Tab>('sl.libTab', 'folders')
  const [params, setParams] = useSearchParams()
  const folderId = params.get('folder')
  const [newOpen, setNewOpen] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<PlaylistKind>('manual')
  const [folderOpen, setFolderOpen] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [creating, setCreating] = useState(false)

  const folders = useAsync(() => db.listFolders(), [user?.id])
  const playlists = useAsync(() => db.listPlaylists(), [user?.id])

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
  const activeTab = folderId ? 'folders' : tab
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
    setCreating(true)
    try {
      const pl = await db.createPlaylist(user.id, name.trim(), kind, currentFolder?.id ?? null)
      if (kind !== 'manual') {
        await db.saveSmartRules(pl.id, { match: 'all', rules: [] }, 'publication_asc')
      }
      setNewOpen(false); setName(''); playlists.reload()
      toast.push(`Created “${pl.name}”`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not create', 'err')
    } finally { setCreating(false) }
  }

  async function createFolder() {
    if (!user || !folderName.trim() || creating) return
    setCreating(true)
    try {
      const folder = await db.createFolder(user.id, folderName.trim(), currentFolder?.id ?? null)
      folders.setData([...(folders.data ?? []), folder])
      setFolderOpen(false); setFolderName(''); folders.reload()
      setParams({ folder: folder.id })
      toast.push('Folder created')
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not create', 'err')
    } finally { setCreating(false) }
  }

  return (
    <div className="animate-rise px-4 pt-5 md:px-6 lg:px-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-[26px] font-extrabold tracking-tight">Library</h1>
        <IconButton label="New playlist" onClick={() => setNewOpen(true)}>
          <PlusIcon />
        </IconButton>
      </div>

      <div className="mt-4 flex gap-2">
        {([['playlists', 'Playlists'], ['folders', 'Folders'], ['smart', 'Smart']] as const).map(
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
      </div>

      {playlists.error ? <ErrorBox error={playlists.error} retry={playlists.reload} /> : null}

      <div className="mt-5 pb-10">
        {activeTab === 'folders' ? (
          <>
            <nav aria-label="Folder path" className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              <Link to={libraryFolder(null)} className="focusable text-ink-2 hover:text-ink" onClick={() => setTab('folders')}>Folders</Link>
              {path.map((folder) => (
                <span key={folder.id} className="inline-flex min-w-0 items-center gap-2">
                  <ChevronIcon className="h-3 w-3 shrink-0 text-ink-3" />
                  {folder.id === currentFolder?.id ? <span aria-current="page" className="break-all font-semibold">{folder.name}</span> : (
                    <Link to={libraryFolder(folder.id)} className="focusable break-all text-ink-2 hover:text-ink">{folder.name}</Link>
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
                  <Link to={currentFolder ? `/import?folder=${encodeURIComponent(currentFolder.id)}` : '/import?target=playlist'}
                    className="focusable inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-semibold text-white">
                    <PlusIcon className="h-4 w-4" /> Create reading order
                  </Link>
                </div>
                {playlists.loading && !playlists.data && !visibleFolders.length ? (
                  <p className="text-sm text-ink-2" role="status">Loading reading orders…</p>
                ) : !visibleFolders.length && !(byFolder.get(currentFolder?.id ?? null)?.length) ? (
                  <Empty icon={<FolderIcon className="h-7 w-7" />} title={currentFolder ? 'This folder is empty' : 'Start organizing your Library'}
                    body="Create a folder to group reading orders, or create a reading order here." />
                ) : (
                  <ul className="divide-y divide-line border-y border-line">
                    {visibleFolders.map((folder) => (
                      <li key={folder.id}>
                        <Link to={libraryFolder(folder.id)} className="focusable flex min-h-14 items-center gap-3 rounded-lg px-3 hover:bg-surface">
                          <FolderIcon className="h-5 w-5 shrink-0 text-accent" />
                          <span className="min-w-0 flex-1 break-words text-sm font-semibold">{folder.name}</span>
                          <ChevronIcon className="h-4 w-4 shrink-0 text-ink-3" />
                        </Link>
                      </li>
                    ))}
                    {(byFolder.get(currentFolder?.id ?? null) ?? []).map((playlist) => (
                      <li key={playlist.id}>
                        <Link to={`/playlist/${playlist.id}`} className="focusable flex min-h-14 items-center gap-3 rounded-lg px-3 hover:bg-surface">
                          <ListIcon className="h-5 w-5 shrink-0 text-ink-2" />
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
                {p.kind !== 'manual'
                  ? <SparkIcon className="h-5 w-5 shrink-0 text-accent" />
                  : <ListIcon className="h-5 w-5 shrink-0 text-ink-3" />}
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

      <Sheet
        open={newOpen} onClose={() => setNewOpen(false)} title={currentFolder ? `New playlist in ${currentFolder.name}` : "New playlist"}
        footer={
          <>
            <Button onClick={() => setNewOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={create} busy={creating} disabled={!name.trim()}>Create</Button>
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
