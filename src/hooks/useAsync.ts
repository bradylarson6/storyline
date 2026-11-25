import { useCallback, useEffect, useRef, useState } from 'react'

export interface AsyncState<T> {
  data: T | null
  loading: boolean
  error: string | null
  reload: () => void
  setData: (t: T | null) => void
}

/** Minimal async-state hook. Guards against setState after unmount and races. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const run = useRef(0)
  const fnRef = useRef(fn)
  fnRef.current = fn

  useEffect(() => {
    const id = ++run.current
    let alive = true
    setLoading(true)
    setError(null)
    fnRef.current()
      .then((d) => { if (alive && id === run.current) { setData(d); setLoading(false) } })
      .catch((e: unknown) => {
        if (!alive || id !== run.current) return
        setError(e instanceof Error ? e.message : String(e))
        setLoading(false)
      })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  return { data, loading, error, reload, setData }
}

/** Debounced value, for search-as-you-type without hammering the database. */
export function useDebounced<T>(value: T, ms = 220): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/** Tailwind-free media query hook, so layout decisions can be made in JS. */
export function useMedia(query: string): boolean {
  const [match, setMatch] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  )
  useEffect(() => {
    const m = window.matchMedia(query)
    const on = () => setMatch(m.matches)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [query])
  return match
}

/** Persisted local state for view preferences (never for catalog data). */
export function useLocal<T>(key: string, initial: T): [T, (t: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : initial
    } catch { return initial }
  })
  const set = useCallback((t: T) => {
    setV(t)
    try { localStorage.setItem(key, JSON.stringify(t)) } catch { /* private mode */ }
  }, [key])
  return [v, set]
}
