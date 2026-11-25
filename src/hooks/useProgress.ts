import { useCallback, useEffect, useState } from 'react'
import type { ReadingStatus } from '@/types/db'
import * as db from '@/lib/db'

/**
 * Reading progress for a set of issues, held in one map.
 *
 * reading_progress is the single source of truth keyed (user, issue), so a
 * change made here is immediately true in every playlist, journey and series
 * view that references the same issue — nothing is copied.
 */
export function useProgress(userId: string | null, issueIds: string[], bookIds: string[] = []) {
  const [map, setMap] = useState<Map<string, ReadingStatus>>(new Map())
  const [loading, setLoading] = useState(false)
  const issueKey = issueIds.join(',')
  const bookKey = bookIds.join(',')

  useEffect(() => {
    if (!userId || (!issueIds.length && !bookIds.length)) { setMap(new Map()); return }
    let alive = true
    setLoading(true)
    db.getProgressFor(issueIds, bookIds)
      .then((m) => { if (alive) { setMap(m); setLoading(false) } })
      .catch(() => { if (alive) setLoading(false) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, issueKey, bookKey])

  const isDone = useCallback((id: string) => map.get(id) === 'completed', [map])

  /** Optimistic single toggle; reverts on failure. */
  const toggle = useCallback(async (id: string, kind: 'issue' | 'book' = 'issue') => {
    if (!userId) return
    const next: ReadingStatus = map.get(id) === 'completed' ? 'unread' : 'completed'
    const prev = new Map(map)
    setMap((m) => { const n = new Map(m); n.set(id, next); return n })
    try {
      await db.setProgress(
        userId,
        kind === 'issue' ? { issueId: id } : { bookId: id },
        next,
      )
    } catch (e) {
      setMap(prev)
      throw e
    }
  }, [userId, map])

  /** Bulk complete / reset — "complete all", "mark all through #X". */
  const setMany = useCallback(async (ids: string[], status: ReadingStatus) => {
    if (!userId || !ids.length) return
    const prev = new Map(map)
    setMap((m) => { const n = new Map(m); ids.forEach((i) => n.set(i, status)); return n })
    try {
      if (status === 'unread') await db.clearProgress(ids)
      else await db.setProgressBulk(userId, ids, status)
    } catch (e) {
      setMap(prev)
      throw e
    }
  }, [userId, map])

  const doneCount = Array.from(map.values()).filter((s) => s === 'completed').length

  return { map, isDone, toggle, setMany, doneCount, loading, setMap }
}
