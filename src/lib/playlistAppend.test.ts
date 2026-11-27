import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addIssuesToPlaylist } from './db'

const { from, existing, last, insert, updated } = vi.hoisted(() => ({
  from: vi.fn(), existing: vi.fn(), last: vi.fn(), insert: vi.fn(), updated: vi.fn(),
}))
vi.mock('./supabase', () => ({ supabase: { from } }))

beforeEach(() => {
  vi.resetAllMocks()
  last.mockResolvedValue({ data: [{ position: 7 }], error: null })
  updated.mockResolvedValue({ error: null })
  from.mockImplementation((table: string) => table === 'playlists'
    ? { update: () => ({ eq: updated }) }
    : {
        select: () => ({ eq: () => ({ in: existing, order: () => ({ limit: last }) }) }),
        insert,
      })
})

describe('append playlist issues', () => {
  it('skips duplicates and inserts only an issue target, with the series as a display group', async () => {
    existing.mockResolvedValue({ data: [{ issue_id: 'already-there' }], error: null })
    insert.mockResolvedValue({ error: null })
    const item = { issueId: 'new-issue', seriesId: 'series' }
    const added = await addIssuesToPlaylist('playlist', [{ issueId: 'already-there', seriesId: 'series' }, item, item])
    expect(added).toBe(1)
    expect(insert).toHaveBeenCalledWith([{
      playlist_id: 'playlist', position: 8, kind: 'issue', issue_id: 'new-issue', group_series_id: 'series',
    }])
  })

  it('refetches on a duplicate conflict before appending again', async () => {
    existing.mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [{ issue_id: 'new-issue' }], error: null })
    insert.mockResolvedValueOnce({ error: { code: '23505' } })
    expect(await addIssuesToPlaylist('playlist', [{ issueId: 'new-issue', seriesId: null }])).toBe(0)
    expect(insert).toHaveBeenCalledTimes(1)
  })
})
