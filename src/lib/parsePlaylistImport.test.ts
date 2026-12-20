import { describe, expect, it } from 'vitest'
import { isPlaylistShaped, parsePlaylistImport } from '@/lib/parsePlaylistImport'

const issuesIn = (text: string, i: number) =>
  parsePlaylistImport(text).journeys[i].entries.map((e) => ({
    series: e.seriesName, issues: e.issueNumbers,
  }))

describe('markdown headings', () => {
  const md = [
    '# Essential Spider-Man',
    '',
    '## Kraven’s Last Hunt',
    '',
    'Web of Spider-Man (1985) #31',
    'The Amazing Spider-Man (1963) #293',
    '',
    '## Spider-Man: Life Story',
    '',
    'Spider-Man: Life Story (2019) #1-6',
  ].join('\n')

  it('reads the first level as the playlist and the second as journeys', () => {
    const doc = parsePlaylistImport(md)
    expect(doc.playlistName).toBe('Essential Spider-Man')
    expect(doc.journeys.map((j) => j.title)).toEqual(['Kraven’s Last Hunt', 'Spider-Man: Life Story'])
    expect(doc.loose).toEqual([])
    expect(isPlaylistShaped(doc)).toBe(true)
  })

  it('keeps each journey’s issues with that journey', () => {
    expect(issuesIn(md, 0)).toEqual([
      { series: 'Web of Spider-Man', issues: ['31'] },
      { series: 'The Amazing Spider-Man', issues: ['293'] },
    ])
    expect(issuesIn(md, 1)).toEqual([
      { series: 'Spider-Man: Life Story', issues: ['1', '2', '3', '4', '5', '6'] },
    ])
  })

  it('never reads a heading as a comic', () => {
    const doc = parsePlaylistImport(md)
    const everyLine = doc.journeys.flatMap((j) => j.entries.map((e) => e.raw))
    expect(everyLine).not.toContain('## Kraven’s Last Hunt')
    expect(everyLine).not.toContain('Kraven’s Last Hunt')
  })

  it('takes the description between the playlist heading and the first journey', () => {
    const doc = parsePlaylistImport([
      '# Essential Spider-Man',
      'The short path through the character.',
      '## Kraven’s Last Hunt',
      'Web of Spider-Man (1985) #31',
    ].join('\n'))
    expect(doc.description).toBe('The short path through the character.')
    expect(doc.journeys[0].entries).toHaveLength(1)
  })

  it('treats a document headed only at one level as a list of journeys', () => {
    const doc = parsePlaylistImport([
      '## Kraven’s Last Hunt',
      'Web of Spider-Man (1985) #31',
      '## Spider-Man: Life Story',
      'Spider-Man: Life Story (2019) #1',
    ].join('\n'))
    expect(doc.playlistName).toBeNull()
    expect(doc.journeys.map((j) => j.title)).toEqual(['Kraven’s Last Hunt', 'Spider-Man: Life Story'])
    expect(isPlaylistShaped(doc)).toBe(true)
  })

  it('reads setext underlines', () => {
    const doc = parsePlaylistImport([
      'Essential Spider-Man',
      '====================',
      'Kraven’s Last Hunt',
      '------------------',
      'Web of Spider-Man (1985) #31',
    ].join('\n'))
    expect(doc.playlistName).toBe('Essential Spider-Man')
    expect(doc.journeys.map((j) => j.title)).toEqual(['Kraven’s Last Hunt'])
    expect(doc.journeys[0].entries.map((e) => e.seriesName)).toEqual(['Web of Spider-Man'])
  })

  it('reads an all-bold line as a journey heading', () => {
    const doc = parsePlaylistImport([
      '**Kraven’s Last Hunt**',
      'Web of Spider-Man (1985) #31',
      '**Spider-Man: Life Story**',
      'Spider-Man: Life Story (2019) #1',
    ].join('\n'))
    expect(doc.journeys.map((j) => j.title)).toEqual(['Kraven’s Last Hunt', 'Spider-Man: Life Story'])
  })

  it('does not lose issues listed under a deeper heading', () => {
    const doc = parsePlaylistImport([
      '# Marvel',
      '## Spider-Man',
      '### Kraven’s Last Hunt',
      'Web of Spider-Man (1985) #31',
    ].join('\n'))
    expect(doc.playlistName).toBe('Marvel')
    expect(doc.journeys.map((j) => j.title)).toEqual(['Spider-Man', 'Kraven’s Last Hunt'])
    expect(doc.journeys[1].entries).toHaveLength(1)
  })
})

describe('markdown that lost its # markers', () => {
  // This is the common case: copying out of a rendered page or a chat keeps the
  // text and drops the syntax, and the result has to import the same way.
  const stripped = [
    'Essential Spider-Man',
    '',
    'Kraven’s Last Hunt',
    '',
    'Web of Spider-Man (1985) #31',
    'The Amazing Spider-Man (1963) #293',
    '',
    'Spider-Man: Life Story',
    '',
    'Spider-Man: Life Story (2019) #1-6',
  ].join('\n')

  it('finds the playlist and both journeys from the layout alone', () => {
    const doc = parsePlaylistImport(stripped)
    expect(doc.playlistName).toBe('Essential Spider-Man')
    expect(doc.journeys.map((j) => j.title)).toEqual(['Kraven’s Last Hunt', 'Spider-Man: Life Story'])
    expect(doc.journeys.every((j) => j.source === 'layout')).toBe(true)
    expect(isPlaylistShaped(doc)).toBe(true)
  })

  it('assigns every issue to the right journey', () => {
    expect(issuesIn(stripped, 0).map((e) => e.series))
      .toEqual(['Web of Spider-Man', 'The Amazing Spider-Man'])
    expect(issuesIn(stripped, 1)[0].issues).toEqual(['1', '2', '3', '4', '5', '6'])
  })

  it('names journeys without a playlist heading', () => {
    const doc = parsePlaylistImport([
      'Kraven’s Last Hunt',
      'Web of Spider-Man (1985) #31',
      'Spider-Man: Life Story',
      'Spider-Man: Life Story (2019) #1',
    ].join('\n'))
    expect(doc.playlistName).toBeNull()
    expect(doc.journeys.map((j) => j.title)).toEqual(['Kraven’s Last Hunt', 'Spider-Man: Life Story'])
  })

  it('leaves a plain list of series alone', () => {
    // Nothing here names an issue or a year, so every line is an entry and
    // none of them is a heading. This is the existing single-order paste.
    const doc = parsePlaylistImport([
      'Books of Doom',
      'Fantastic Four',
      'Doctor Strange',
    ].join('\n'))
    expect(doc.structured).toBe(false)
    expect(doc.journeys).toEqual([])
    expect(doc.loose.map((e) => e.seriesName))
      .toEqual(['Books of Doom', 'Fantastic Four', 'Doctor Strange'])
    expect(isPlaylistShaped(doc)).toBe(false)
  })

  it('leaves a flat crossover order alone', () => {
    // Every line carries an issue reference, so there is no heading to find
    // and the whole paste is one sequence -- the Vader Down case.
    const doc = parsePlaylistImport([
      'Star Wars: Vader Down #1',
      'Darth Vader (2015) #13',
      'Star Wars (2015) #13',
    ].join('\n'))
    expect(doc.structured).toBe(false)
    expect(doc.loose).toHaveLength(3)
  })

  it('treats a whole-series line after a run as an entry, not a heading', () => {
    const doc = parsePlaylistImport([
      'Kraven’s Last Hunt',
      'Web of Spider-Man (1985) #31',
      'Daredevil',
    ].join('\n'))
    expect(doc.journeys).toHaveLength(1)
    expect(doc.journeys[0].entries.map((e) => e.seriesName)).toEqual(['Web of Spider-Man', 'Daredevil'])
  })

  it('does not treat a numbered list item as a heading', () => {
    const doc = parsePlaylistImport([
      'Kraven’s Last Hunt',
      '1. Web of Spider-Man (1985) #31',
      '2. Daredevil',
    ].join('\n'))
    expect(doc.journeys).toHaveLength(1)
    expect(doc.journeys[0].entries).toHaveLength(2)
  })
})

describe('shape', () => {
  it('a single titled list is not a playlist', () => {
    const doc = parsePlaylistImport([
      '## Kraven’s Last Hunt',
      'Web of Spider-Man (1985) #31',
    ].join('\n'))
    expect(doc.journeys).toHaveLength(1)
    expect(isPlaylistShaped(doc)).toBe(false)
  })

  it('a named playlist with one journey is a playlist', () => {
    const doc = parsePlaylistImport([
      '# Essential Spider-Man',
      '## Kraven’s Last Hunt',
      'Web of Spider-Man (1985) #31',
    ].join('\n'))
    expect(isPlaylistShaped(doc)).toBe(true)
  })

  it('ignores a journey heading with nothing under it', () => {
    const doc = parsePlaylistImport([
      '# Essential Spider-Man',
      '## Sources',
      '## Kraven’s Last Hunt',
      'Web of Spider-Man (1985) #31',
    ].join('\n'))
    expect(doc.journeys.filter((j) => j.entries.length > 0).map((j) => j.title))
      .toEqual(['Kraven’s Last Hunt'])
  })
})
