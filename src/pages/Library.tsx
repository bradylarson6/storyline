import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAsync, useLocal } from '@/hooks/useAsync'
import { useAuth } from '@/hooks/useAuth'
import * as db from '@/lib/db'
import { Button, Empty, ErrorBox, Sheet, Tag, useToast, IconButton } from '@/components/ui'
import { PlusIcon, FolderIcon, ChevronIcon, SparkIcon, ListIcon } from '@/components/Icons'
import type { PlaylistKind } from '@/types/db'

type Tab = 'playlists' | 'folders' | 'smart'

/** Library: folders -> playlists. Issues live one level deeper, in the playlist. */
export default function Library() {
  const { user } = useAuth()
  const toast = useToast()
  const [tab, setTab] = useLocal<Tab>('sl.libTab', 'playlists')
  const [newOpen, setNewOpen] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<PlaylistKind>('manual')
  const [folderOpen, setFolderOpen] = useState(false)
  const [folderName, setFolderName] = useState('')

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

  const shown = useMemo(() => {
    const all = playlists.data ?? []
    if (tab === 'smart') return all.filter((p) => p.kind !== 'manual')
    return all
  }, [playlists.data, tab])

  async function create() {
    if (!user || !name.trim()) return
    try {
      const pl = await db.createPlaylist(user.id, name.trim(), kind)
      if (kind !== 'manual') {
        await db.saveSmartRules(pl.id, { match: 'all', rules: [] }, 'publication_asc')
      }
      setNewOpen(false); setName(''); playlists.reload()
      toast.push(`Created “${pl.name}”`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not create', 'err')
    }
  }

  async function createFolder() {
    if (!user || !folderName.trim()) return
    try {
      await db.createFolder(user.id, folderName.trim())
      setFolderOpen(false); setFolderName(''); folders.reload()
      toast.push('Folder created')
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not create', 'err')
    }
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
              key={id} type="button" onClick={() => setTab(id)}
              className={`focusable min-h-[38px] rounded-full border px-4 text-[13px] font-semibold transition-colors ${
                tab === id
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
        {tab === 'folders' ? (
          <>
            <div className="mb-3">
              <Button size="sm" onClick={() => setFolderOpen(true)}>
                <PlusIcon className="h-4 w-4" /> New folder
              </Button>
            </div>
            {(folders.data?.length ?? 0) === 0 ? (
              <Empty
                icon={<FolderIcon className="h-7 w-7" />}
                title="No folders yet"
                body="Folders group playlists — for example Marvel, Star Wars, or Biographies."
              />
            ) : (
              <div className="flex flex-col gap-1">
                {folders.data!.map((f) => {
                  const items = byFolder.get(f.id) ?? []
                  return (
                    <div key={f.id} className="rounded-xl border border-line bg-elev">
                      <div className="flex items-center gap-3 px-3.5 py-3">
                        <FolderIcon className="h-5 w-5 shrink-0 text-ink-3" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-semibold">{f.name}</p>
                          <p className="text-[12px] text-ink-3">
                            {items.length} playlist{items.length === 1 ? '' : 's'}
                          </p>
                        </div>
                      </div>
                      {items.length ? (
                        <div className="border-t border-line px-2 py-1">
                          {items.map((p) => (
                            <Link
                              key={p.id} to={`/playlist/${p.id}`}
                              className="focusable flex min-h-[44px] items-center gap-2 rounded-lg px-2 text-[13.5px] text-ink-2 hover:bg-white/[0.05] hover:text-ink"
                            >
                              <span className="flex-1 truncate">{p.name}</span>
                              <ChevronIcon className="h-4 w-4 text-ink-3" />
                            </Link>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )}
          </>
        ) : shown.length === 0 ? (
          <Empty
            icon={<ListIcon className="h-7 w-7" />}
            title={tab === 'smart' ? 'No smart playlists' : 'Your library is empty'}
            body={
              tab === 'smart'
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
        open={newOpen} onClose={() => setNewOpen(false)} title="New playlist"
        footer={
          <>
            <Button onClick={() => setNewOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={create} disabled={!name.trim()}>Create</Button>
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
        open={folderOpen} onClose={() => setFolderOpen(false)} title="New folder"
        footer={
          <>
            <Button onClick={() => setFolderOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={createFolder} disabled={!folderName.trim()}>Create</Button>
          </>
        }
      >
        <input
          value={folderName} onChange={(e) => setFolderName(e.target.value)} autoFocus
          placeholder="e.g. Star Wars"
          className="focusable h-11 w-full rounded-xl border border-line-hi bg-surface px-3 text-[15px] text-ink placeholder:text-ink-3"
        />
      </Sheet>
    </div>
  )
}
