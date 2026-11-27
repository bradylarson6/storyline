import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The matcher talks to Postgres through `match_series_candidates`. These tests
 * are about the ranking decision made on top of whatever that RPC returns, so
 * the RPC is stubbed and the real one is covered by scripts/smoke_test.py.
 */
const rpc = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: { rpc: (...args: unknown[]) => rpc(...args) },
  isConfigured: true,
}))
vi.mock('@/lib/db', () => ({}))

const { CONFIDENT, TIE, autoSelect, isTied, matchEntries } = await import('@/lib/importOrder')
type Candidate = Parameters<typeof isTied>[0][number]

let nextId = 0
const candidate = (name: string, score: number, volume_year: number | null = null): Candidate => ({
  id: `s${(nextId += 1)}`,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  name,
  volume_year,
  publisher_name: 'Marvel',
  issue_count: 50,
  status: 'completed',
  score,
})

/** The real shape of the problem: four runs all genuinely called "Avengers". */
const fourAvengersVolumes = () => [
  candidate('Avengers', 1, 1998),
  candidate('Avengers', 1, 2010),
  candidate('Avengers', 1, 2013),
  candidate('Avengers', 1, 2018),
]

beforeEach(() => {
  rpc.mockReset()
  nextId = 0
})

describe('isTied', () => {
  it('calls four identically named volumes a tie', () => {
    expect(isTied(fourAvengersVolumes())).toBe(true)
  })

  it('is not a tie when only one volume came back', () => {
    expect(isTied([candidate('Immortal Hulk', 1)])).toBe(false)
  })

  it('is not a tie on an empty list', () => {
    expect(isTied([])).toBe(false)
  })

  it('is not a tie when the runner-up is clearly behind', () => {
    expect(isTied([candidate('Avengers', 1), candidate('New Avengers', 0.9)])).toBe(false)
  })

  it('only looks at the top two', () => {
    // A clear winner stays a winner however crowded the tail is.
    expect(isTied([
      candidate('Darth Vader', 1),
      candidate('Darth Vader and the Lost Command', 0.5),
      candidate('Darth Vader and the Ninth Assassin', 0.5),
    ])).toBe(false)
  })

  it('treats a gap narrower than the threshold as a tie', () => {
    expect(isTied([candidate('Avengers', 1), candidate('Avengers', 1 - TIE / 2)])).toBe(true)
  })

  it('treats a gap at the threshold as a ranking', () => {
    expect(isTied([candidate('Avengers', 1), candidate('Avengers', 1 - TIE)])).toBe(false)
  })
})

describe('autoSelect', () => {
  it('refuses to pre-select among four Avengers volumes', () => {
    // This is the whole point: every one of them scores 1.00, so picking the
    // first is a coin flip dressed as certainty.
    expect(autoSelect(fourAvengersVolumes())).toBe(false)
  })

  it('pre-selects a strong, unambiguous match', () => {
    expect(autoSelect([candidate('Immortal Hulk', 1)])).toBe(true)
    expect(autoSelect([candidate('Avengers', 1), candidate('New Avengers', 0.6)])).toBe(true)
  })

  it('refuses to pre-select a weak match even when it is unambiguous', () => {
    expect(autoSelect([candidate('Time Runs Out Avengers', CONFIDENT - 0.01)])).toBe(false)
  })

  it('pre-selects exactly at the confidence floor', () => {
    expect(autoSelect([candidate('Avengers', CONFIDENT)])).toBe(true)
  })

  it('refuses to pre-select nothing', () => {
    expect(autoSelect([])).toBe(false)
  })
})

describe('the tie threshold stays narrow', () => {
  /*
   * The opposite failure to a bad guess, and the more insidious one: widen
   * TIE carelessly and every line becomes "ambiguous", the importer
   * pre-selects nothing, and a 200-line reading order turns into 200 manual
   * choices. A tie means the catalog genuinely cannot tell two volumes apart,
   * not that the runner-up was somewhere nearby.
   */
  it('is narrower than a realistic near-miss gap', () => {
    expect(TIE).toBeLessThan(0.1)
  })

  it('ranks a clear winner over a close but distinct runner-up', () => {
    // 1.00 against 0.85 is a real near-miss, not a coin flip: "Immortal Hulk"
    // and "Immortal Hulk: The Best Defense" are different comics and the
    // matcher can tell. A gap this size must stay a ranking.
    const c = [candidate('Immortal Hulk', 1), candidate('Immortal Hulk: The Best Defense', 0.85)]
    expect(isTied(c)).toBe(false)
    expect(autoSelect(c)).toBe(true)
  })

  it('still separates a narrower gap that is well clear of the threshold', () => {
    const c = [candidate('Daredevil', 1), candidate('Daredevil: Black Armor', 0.9)]
    expect(isTied(c)).toBe(false)
    expect(autoSelect(c)).toBe(true)
  })
})

describe('matchEntries', () => {
  it('leaves a tied line for the user to choose', async () => {
    rpc.mockResolvedValue({ data: fourAvengersVolumes(), error: null })

    const [entry] = await matchEntries('Avengers #1-3')

    expect(entry.seriesName).toBe('Avengers')
    expect(entry.candidates).toHaveLength(4)
    expect(entry.ambiguous).toBe(true)
    expect(entry.chosen).toBe(null)
  })

  it('does not retry shortened names when the top score is already a tie at 1.00', async () => {
    rpc.mockResolvedValue({ data: fourAvengersVolumes(), error: null })

    await matchEntries('Avengers #1')

    // A tie is not a weak match: one query, then ask the user.
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('pre-selects an unambiguous match', async () => {
    rpc.mockResolvedValue({
      data: [candidate('Immortal Hulk', 1), candidate('Hulk', 0.4)],
      error: null,
    })

    const [entry] = await matchEntries('Immortal Hulk #1')

    expect(entry.ambiguous).toBe(false)
    expect(entry.chosen).toBe(0)
  })

  it('retries on a shortened name when the full one matches poorly', async () => {
    rpc.mockImplementation((_fn: string, args: { q: string }) =>
      Promise.resolve(args.q === 'Fantastic Four'
        ? { data: [candidate('Fantastic Four', 1), candidate('Fantastic Four', 0.3)], error: null }
        : { data: [candidate('Fantastic Four', 0.39)], error: null }))

    const [entry] = await matchEntries('Fantastic Four: Unthinkable #67-68')

    expect(rpc.mock.calls.length).toBeGreaterThan(1)
    expect(entry.chosen).toBe(0)
    expect(entry.candidates[0].score).toBe(1)
  })

  it('keeps a retried match unchosen when the shortened name is itself tied', async () => {
    // "Time Runs Out Avengers" scores 0.35; retrying finds "Avengers", which
    // is four volumes at 1.00. Better match, still not a decision we can make.
    rpc.mockImplementation((_fn: string, args: { q: string }) =>
      Promise.resolve(args.q === 'Time Runs Out Avengers'
        ? { data: [candidate('Avengers', 0.35)], error: null }
        : { data: fourAvengersVolumes(), error: null }))

    const [entry] = await matchEntries('Time Runs Out Avengers #35-36')

    expect(entry.candidates).toHaveLength(4)
    expect(entry.ambiguous).toBe(true)
    expect(entry.chosen).toBe(null)
  })

  it('pre-selects a clear winner over a close but distinct runner-up', async () => {
    rpc.mockResolvedValue({
      data: [candidate('Immortal Hulk', 1), candidate('Immortal Hulk: The Best Defense', 0.85)],
      error: null,
    })

    const [entry] = await matchEntries('Immortal Hulk #1-5')

    expect(entry.ambiguous).toBe(false)
    expect(entry.chosen).toBe(0)
    expect(entry.candidates[0].name).toBe('Immortal Hulk')
  })

  it('pre-selects most of an ordinary paste, stopping only on the undecidable line', async () => {
    // What makes the importer worth using: a clean paste should need almost no
    // intervention. Only the line the catalog genuinely cannot resolve asks.
    rpc.mockImplementation((_fn: string, args: { q: string }) =>
      Promise.resolve(args.q === 'Avengers'
        ? { data: fourAvengersVolumes(), error: null }
        : { data: [candidate(args.q, 1), candidate(`${args.q}: Annual`, 0.85)], error: null }))

    const entries = await matchEntries([
      'Immortal Hulk #1-5',
      'Darth Vader (2015) #1-6',
      'Avengers #1',
      'Daredevil #1',
    ].join('\n'))

    expect(entries.map((e) => e.chosen)).toEqual([0, 0, null, 0])
    expect(entries.filter((e) => e.ambiguous)).toHaveLength(1)
  })

  it('does not query the catalog for a line it could not parse', async () => {
    rpc.mockResolvedValue({ data: [], error: null })

    const [entry] = await matchEntries('#1-3')

    expect(rpc).not.toHaveBeenCalled()
    expect(entry.problem).not.toBe(null)
    expect(entry.chosen).toBe(null)
  })

  it('matches each piece of a compound line separately', async () => {
    rpc.mockImplementation((_fn: string, args: { q: string }) =>
      Promise.resolve({ data: [candidate(args.q, 1), candidate(`${args.q} Annual`, 0.5)], error: null }))

    const entries = await matchEntries('Avengers #35-36, New Avengers #24-25')

    expect(entries.map((e) => e.seriesName)).toEqual(['Avengers', 'New Avengers'])
    expect(entries.every((e) => e.chosen === 0)).toBe(true)
  })

  it('passes the parsed volume year to the matcher as a hint', async () => {
    rpc.mockResolvedValue({ data: [candidate('Darth Vader', 1)], error: null })

    await matchEntries('Darth Vader (2015) #1')

    expect(rpc).toHaveBeenCalledWith('match_series_candidates',
      expect.objectContaining({ q: 'Darth Vader', year_hint: 2015 }))
  })
})
