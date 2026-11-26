import type { Folder } from '@/types/db'

export const SAMPLE_FOLDERS: Folder[] = [
  { id: 'star-wars', name: 'Star Wars', parent_id: null },
  { id: 'vader', name: 'Vader', parent_id: 'star-wars' },
  { id: 'crossovers', name: 'Crossovers', parent_id: 'vader' },
].map((folder, position) => ({
  ...folder, position, user_id: 'preview', created_at: '',
}))
