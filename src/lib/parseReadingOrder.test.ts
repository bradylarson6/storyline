import { describe, expect, it } from 'vitest'
import { parseReadingOrder, type ParsedEntry } from '@/lib/parseReadingOrder'

/** Shorthand: just the fields a reading order actually has to get right. */
const shape = (e: ParsedEntry) => ({
  seriesName: e.seriesName,
  issueNumbers: e.issueNumbers,
  wholeSeries: e.wholeSeries,
})

const names = (text: string) => parseReadingOrder(text).map((e) => e.seriesName)

describe('bare integer list numbering', () => {
  // Regression: "1 Books of Doom" parsed as a series called "1 Books of Doom",
  // which matched nothing in the catalog.
  it('strips leading numbers from a numbered list', () => {
    const got = parseReadingOrder([
      '1 Books of Doom',
      '2 Fantastic Four #67-70',
      '3 Doctor Strange #1',
    ].join('\n'))

    expect(got.map(shape)).toEqual([
      { seriesName: 'Books of Doom', issueNumbers: [], wholeSeries: true },
      { seriesName: 'Fantastic Four', issueNumbers: ['67', '68', '69', '70'], wholeSeries: false },
      { seriesName: 'Doctor Strange', issueNumbers: ['1'], wholeSeries: false },
    ])
  })

  it('strips the marker from a numbered line that also carries a year and a range', () => {
    const got = parseReadingOrder([
      '1 Books of Doom (2005) #1-6',
      '2 Fantastic Four #500',
      '3 Doctor Strange #1',
    ].join('\n'))

    expect(got[0].seriesName).toBe('Books of Doom')
    expect(got[0].volumeYear).toBe(2005)
    expect(got[0].issueNumbers).toEqual(['1', '2', '3', '4', '5', '6'])
  })

  it('keeps the numbering decision for the whole document, not per line', () => {
    // Every line is numbered, including ones whose title also starts with a
    // digit. Both leading integers must go, and only the marker.
    expect(names(['1 100 Bullets', '2 1602', '3 Avengers #1'].join('\n')))
      .toEqual(['100 Bullets', '1602', 'Avengers'])
  })

  it('still handles "1." and bullet markers', () => {
    expect(names(['1. Avengers #1', '- New Avengers #2', '• Thor #3'].join('\n')))
      .toEqual(['Avengers', 'New Avengers', 'Thor'])
  })

  it('does not strip when a single line happens to start with a number', () => {
    expect(names('100 Bullets')).toEqual(['100 Bullets'])
  })
})

describe('titles that legitimately start with digits', () => {
  it('leaves a list of digit-leading titles alone', () => {
    // "1602" and "2000 AD" never match the bare marker at all (no space after
    // the first 1-3 digits); "100 Bullets" does, so the document-level guard
    // is what protects it.
    expect(names(['100 Bullets', '1602', '2000 AD'].join('\n')))
      .toEqual(['100 Bullets', '1602', '2000 AD'])
  })

  it('does not treat high, unordered leading numbers as list markers', () => {
    expect(names(['100 Bullets', '365 Days', '52 Aftermath'].join('\n')))
      .toEqual(['100 Bullets', '365 Days', '52 Aftermath'])
  })

  it('keeps digits inside a title with an issue reference', () => {
    expect(parseReadingOrder('100 Bullets #1-3').map(shape)).toEqual([
      { seriesName: '100 Bullets', issueNumbers: ['1', '2', '3'], wholeSeries: false },
    ])
  })

  it('keeps a number that is part of the title, not an issue', () => {
    expect(names(['4 Kids Walk Into a Bank', 'Fantastic Four'].join('\n')))
      .toEqual(['4 Kids Walk Into a Bank', 'Fantastic Four'])
  })
})

describe('trailing edition descriptors', () => {
  // Regression: "Triumph and Torment Graphic novel" scored 75% against the
  // catalog's "Triumph and Torment GN" because the format tail went into the
  // match query.
  it('strips "Graphic novel"', () => {
    expect(names('Doctor Strange and Doctor Doom: Triumph and Torment Graphic novel'))
      .toEqual(['Doctor Strange and Doctor Doom: Triumph and Torment'])
  })

  it('strips a format tail that follows a volume year', () => {
    const [e] = parseReadingOrder(
      'Doctor Strange and Doctor Doom: Triumph and Torment (1989) Graphic novel')
    expect(e.seriesName).toBe('Doctor Strange and Doctor Doom: Triumph and Torment')
    expect(e.volumeYear).toBe(1989)
    expect(e.wholeSeries).toBe(true)
  })

  it('strips the other format tails', () => {
    expect(names([
      'Hulk: Gray TPB',
      'Infinity Gauntlet Omnibus',
      'Daredevil Born Again Epic Collection',
      'Marvels HC',
    ].join('\n'))).toEqual([
      'Hulk: Gray',
      'Infinity Gauntlet',
      'Daredevil Born Again',
      'Marvels',
    ])
  })

  it('strips a format tail that follows an issue reference', () => {
    expect(parseReadingOrder('Secret Wars #1-9 TPB').map(shape)).toEqual([
      {
        seriesName: 'Secret Wars',
        issueNumbers: ['1', '2', '3', '4', '5', '6', '7', '8', '9'],
        wholeSeries: false,
      },
    ])
  })
})

describe('compound lines naming several series', () => {
  // Regression: parsed as one line this became a nonsense title and silently
  // lost the second series' issues entirely.
  it('splits two series with their own issue blocks', () => {
    expect(parseReadingOrder('Avengers #35-44, New Avengers #24-33').map(shape)).toEqual([
      {
        seriesName: 'Avengers',
        issueNumbers: ['35', '36', '37', '38', '39', '40', '41', '42', '43', '44'],
        wholeSeries: false,
      },
      {
        seriesName: 'New Avengers',
        issueNumbers: ['24', '25', '26', '27', '28', '29', '30', '31', '32', '33'],
        wholeSeries: false,
      },
    ])
  })

  it('numbers the split pieces sequentially', () => {
    const got = parseReadingOrder([
      'Avengers #1',
      'Avengers #35-36, New Avengers #24-25',
      'Thor #1',
    ].join('\n'))
    expect(got.map((e) => e.seq)).toEqual([1, 2, 3, 4])
    expect(got.map((e) => e.seriesName)).toEqual(['Avengers', 'Avengers', 'New Avengers', 'Thor'])
  })

  it('keeps the raw line on every piece it split', () => {
    const raw = 'Avengers #35-36, New Avengers #24-25'
    expect(parseReadingOrder(raw).map((e) => e.raw)).toEqual([raw, raw])
  })

  it('drops an arc label before the last colon or slash', () => {
    expect(names('Avengers / New Avengers: Time Runs Out #35-36, New Avengers #24-25'))
      .toEqual(['Time Runs Out', 'New Avengers'])
  })

  it('does not split one series that lists several issue groups', () => {
    // "#67-70, #500" is one issue block, not two series.
    expect(parseReadingOrder('Fantastic Four #67-70, #500').map(shape)).toEqual([
      {
        seriesName: 'Fantastic Four',
        issueNumbers: ['67', '68', '69', '70', '500'],
        wholeSeries: false,
      },
    ])
  })

  it('yields exactly five issues for "#67-70, #500"', () => {
    expect(parseReadingOrder('Fantastic Four #67-70, #500')[0].issueNumbers).toHaveLength(5)
  })

  it('does not split a line with a single issue block', () => {
    expect(parseReadingOrder('Avengers #1').map(shape)).toEqual([
      { seriesName: 'Avengers', issueNumbers: ['1'], wholeSeries: false },
    ])
  })
})

describe('volumes, years and subtitles', () => {
  it('pulls a volume year out of the title', () => {
    const [e] = parseReadingOrder('Darth Vader (2015) #1-6')
    expect(e.seriesName).toBe('Darth Vader')
    expect(e.volumeYear).toBe(2015)
    expect(e.issueNumbers).toEqual(['1', '2', '3', '4', '5', '6'])
  })

  it('accepts a year range', () => {
    expect(parseReadingOrder('Avengers (2012-2015) #1')[0].volumeYear).toBe(2012)
  })

  it('strips a subtitle only when the line carried a volume ordinal', () => {
    const [withVol] = parseReadingOrder('Darth Vader Vol. 2: Shadows and Secrets')
    expect(withVol.seriesName).toBe('Darth Vader')
    expect(withVol.volumeOrdinal).toBe(2)

    const [withoutVol] = parseReadingOrder('Star Wars: Vader Down')
    expect(withoutVol.seriesName).toBe('Star Wars: Vader Down')
    expect(withoutVol.volumeOrdinal).toBe(null)
  })
})

describe('whole series and noise', () => {
  it('marks a line with no issue reference as the whole series', () => {
    const [e] = parseReadingOrder('Immortal Hulk')
    expect(e.wholeSeries).toBe(true)
    expect(e.issueNumbers).toEqual([])
  })

  it('drops blank lines, rules and section headers', () => {
    expect(names([
      'Reading order:',
      '',
      '---',
      'Avengers #1',
      'Optional',
      'Thor #1',
    ].join('\n'))).toEqual(['Avengers', 'Thor'])
  })

  it('reports a line it cannot name instead of guessing', () => {
    const [e] = parseReadingOrder('#1-3')
    expect(e.problem).not.toBe(null)
    expect(e.seriesName).toBe('')
  })

  it('expands an en-dash range', () => {
    expect(parseReadingOrder('Avengers #1–3')[0].issueNumbers).toEqual(['1', '2', '3'])
  })

  it('refuses to expand an absurd range', () => {
    // Guard against a typo turning one line into half a million entries.
    expect(parseReadingOrder('Avengers #1-9999')[0].issueNumbers).toEqual(['1'])
  })
})
