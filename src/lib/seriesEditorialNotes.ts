interface SeriesEditorialNote {
  description: string
  writer: string
  universe: string
  sources: { source_name: string; url: string; retrieved_at: string }[]
}

// Source-backed display notes pending catalog ingestion. Live catalog fields take precedence.
export const seriesEditorialNotes: Record<string, SeriesEditorialNote | undefined> = {
  'doctor-doom-and-the-masters-of-evil-2009': {
    description: 'Doctor Doom puts the Sinister Six and other Marvel villains to work in pursuit of a mysterious prize. The four-issue miniseries follows the schemes from the villains’ point of view.',
    writer: 'Paul Tobin',
    universe: 'Marvel',
    sources: [
      {
        source_name: 'Paul Tobin · series and collected edition',
        url: 'https://www.paultobin.net/comic-collection/dr-doom-the-masters-of-evil',
        retrieved_at: '2026-11-26',
      },
      {
        source_name: 'Grand Comics Database · issue #1',
        url: 'https://www.comics.org/issue/565801/',
        retrieved_at: '2026-11-26',
      },
    ],
  },
}
