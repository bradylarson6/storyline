/**
 * Split a pasted document into a playlist and the named journeys inside it.
 *
 *   Playlist -> Journeys -> Issues
 *
 * This layer only decides WHERE the headings are. Each journey's lines then go
 * through `parseReadingOrder` unchanged, so there is exactly one place that
 * knows how to read "Web of Spider-Man (1985) #31", and the matching that
 * follows is the same matching a single-journey paste already gets.
 *
 * Deterministic, like everything else in the import path: no AI, no network.
 * Where the shape is ambiguous the parser prefers to under-split -- a line
 * wrongly treated as a comic shows up in the preview as a row the user can
 * fix, while a comic wrongly treated as a heading silently loses an issue.
 */
import { parseReadingOrder, type ParsedEntry } from '@/lib/parseReadingOrder'

export interface ParsedJourneySection {
  /** Heading text, as written. The user can rename it before importing. */
  title: string
  /** Raw lines under this heading, in order. */
  raw: string
  /** Parsed by the existing single-order parser. */
  entries: ParsedEntry[]
  /** How this heading was found, so the UI can say so honestly. */
  source: 'markdown' | 'layout'
}

export interface ParsedPlaylistDoc {
  /** First-level heading, when the paste has one. */
  playlistName: string | null
  /** Lines between the playlist heading and the first journey heading. */
  description: string | null
  journeys: ParsedJourneySection[]
  /** Entries that appeared before any journey heading. */
  loose: ParsedEntry[]
  /** True when any heading was found at all. */
  structured: boolean
}

/** Lines that carry no content at any level. */
const BLANK = /^\s*$/
/** A horizontal rule, not a setext underline, once it stands alone. */
const RULE = /^\s*(?:\*{3,}|_{3,})\s*$/

const ATX = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const SETEXT_1 = /^\s*={2,}\s*$/
const SETEXT_2 = /^\s*-{2,}\s*$/
/** A line that is nothing but bold text: "**Kraven's Last Hunt**". */
const ALL_BOLD = /^\s*(?:\*\*|__)(.+?)(?:\*\*|__)\s*$/

/** "#13", "#1-6", "Annual #2" — an explicit issue reference. */
const HAS_ISSUE_REF = /#\s*\d/
/** "(2015)" or "(2015-2016)" — a volume year. */
const HAS_YEAR = /\(\s*\d{4}(?:\s*[-–]\s*\d{2,4})?\s*\)/

/** A list marker means a list item, never a heading. */
const LIST_ITEM = /^\s*(?:[-*•●+]|\(?\d{1,3}[.)])\s+\S/

function clean(text: string): string {
  // Strip the inline emphasis markers a heading may still carry, and any
  // trailing colon: "**Kraven's Last Hunt:**" is one heading, not three.
  return text
    .replace(/^\s*(?:\*\*|__|\*|_)+/, '')
    .replace(/(?:\*\*|__|\*|_)+\s*$/, '')
    .replace(/\s*:\s*$/, '')
    .trim()
}

/**
 * Does this line look like a comic rather than a heading?
 *
 * An issue reference or a volume year is the signal. Both are things a
 * reading order writes about a comic and nobody writes in a section title.
 */
function looksLikeComic(line: string): boolean {
  return HAS_ISSUE_REF.test(line) || HAS_YEAR.test(line) || LIST_ITEM.test(line)
}

interface Heading { index: number; level: number; title: string; source: 'markdown' | 'layout' }

/** Markdown headings: ATX (`#`, `##`), setext underlines, and all-bold lines. */
function markdownHeadings(lines: string[]): Heading[] {
  const out: Heading[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (BLANK.test(line)) continue

    const atx = line.match(ATX)
    if (atx) {
      const title = clean(atx[2])
      if (title) out.push({ index: i, level: atx[1].length, title, source: 'markdown' })
      continue
    }

    // Setext: this line is the title, the NEXT one is the underline. A `---`
    // underline only counts under a non-blank line, which is what keeps a
    // horizontal rule between sections from retitling the section above it.
    const next = lines[i + 1]
    if (next && !LIST_ITEM.test(line)) {
      if (SETEXT_1.test(next)) { out.push({ index: i, level: 1, title: clean(line), source: 'markdown' }); continue }
      if (SETEXT_2.test(next) && !looksLikeComic(line)) {
        out.push({ index: i, level: 2, title: clean(line), source: 'markdown' }); continue
      }
    }

    const bold = line.match(ALL_BOLD)
    if (bold && !looksLikeComic(bold[1])) {
      const title = clean(bold[1])
      if (title) out.push({ index: i, level: 2, title, source: 'markdown' })
    }
  }
  return out
}

/**
 * Headings in a paste that lost its `#` markers -- which is most of them, since
 * copying out of a rendered page or a chat keeps the text and drops the syntax.
 *
 * A line with no issue reference and no volume year is a heading candidate.
 * Candidates are only believed when real comic lines exist to be headed:
 *
 *   * A run of candidates at the very top is "playlist, then first journey",
 *     which is exactly the shape of a stripped `#` / `##` document. Anything
 *     between them is the playlist's description.
 *   * A candidate elsewhere heads the lines after it only when a comic line
 *     follows it immediately. A whole-series entry ("Daredevil") carries
 *     neither an issue number nor a year and reads exactly like a title, so
 *     the tie is broken by what comes next: a heading has comics under it.
 */
function layoutHeadings(lines: string[]): { headings: Heading[]; playlistIndex: number | null; descriptionIndexes: number[] } {
  const content = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => !BLANK.test(line) && !RULE.test(line))

  const comics = content.filter(({ line }) => looksLikeComic(line))
  // Nothing recognisable as a comic: this is a plain list of series names, and
  // calling the first one a heading would eat an entry.
  if (comics.length === 0 || content.length === comics.length) {
    return { headings: [], playlistIndex: null, descriptionIndexes: [] }
  }

  const headings: Heading[] = []
  let playlistIndex: number | null = null
  const descriptionIndexes: number[] = []

  // Leading run of candidates.
  let at = 0
  const leading: number[] = []
  while (at < content.length && !looksLikeComic(content[at].line)) {
    leading.push(at)
    at += 1
  }
  if (leading.length >= 2) {
    playlistIndex = content[leading[0]].index
    for (let k = 1; k < leading.length - 1; k += 1) descriptionIndexes.push(content[leading[k]].index)
    const first = content[leading[leading.length - 1]]
    headings.push({ index: first.index, level: 2, title: clean(first.line), source: 'layout' })
  } else if (leading.length === 1) {
    const only = content[leading[0]]
    headings.push({ index: only.index, level: 2, title: clean(only.line), source: 'layout' })
  }

  // The rest: a candidate that follows a comic line and is followed by one.
  let previousWasComic = false
  for (let k = at; k < content.length; k += 1) {
    const { line, index } = content[k]
    const isComic = looksLikeComic(line)
    const nextIsComic = k + 1 < content.length && looksLikeComic(content[k + 1].line)
    if (!isComic && previousWasComic && nextIsComic) {
      const title = clean(line)
      if (title) headings.push({ index, level: 2, title, source: 'layout' })
    }
    previousWasComic = isComic
  }

  return { headings, playlistIndex, descriptionIndexes }
}

export function parsePlaylistImport(text: string): ParsedPlaylistDoc {
  const lines = text.split(/\r?\n/)

  const md = markdownHeadings(lines)
  let headings: Heading[]
  let playlistName: string | null = null
  let descriptionLines: string[] = []
  let playlistIndex: number | null = null
  /** Line numbers that are structure, not content, and must not be parsed. */
  const consumed = new Set<number>()

  if (md.length > 0) {
    // A document with markdown headings is read literally: the shallowest
    // level present is the playlist, anything deeper is a journey. Reading the
    // shallowest level rather than insisting on `#` means a paste that starts
    // at `##` still works.
    const top = Math.min(...md.map((h) => h.level))
    const deeper = md.filter((h) => h.level > top)
    const tops = md.filter((h) => h.level === top)

    if (deeper.length > 0) {
      playlistName = tops[0]?.title ?? null
      playlistIndex = tops[0].index
      consumed.add(tops[0].index)
      // Extra top-level headings are journeys too. A paste that uses `#` for
      // every section would otherwise lose all but the first.
      headings = [...tops.slice(1).map((h) => ({ ...h, level: 2 })), ...deeper]
        .sort((a, b) => a.index - b.index)
      const stop = headings[0]?.index ?? lines.length
      const from = tops[0].index + 1
      for (let i = from; i < stop; i += 1) {
        const line = lines[i]
        if (BLANK.test(line) || SETEXT_1.test(line) || SETEXT_2.test(line) || RULE.test(line)) {
          consumed.add(i)
          continue
        }
        descriptionLines.push(line.trim())
        consumed.add(i)
      }
    } else {
      // Only one level of heading: those are the journeys, and the playlist has
      // no name of its own yet.
      headings = tops.map((h) => ({ ...h, level: 2 }))
    }
  } else {
    const found = layoutHeadings(lines)
    headings = found.headings
    if (found.playlistIndex !== null) {
      playlistName = clean(lines[found.playlistIndex])
      playlistIndex = found.playlistIndex
      consumed.add(found.playlistIndex)
    }
    for (const i of found.descriptionIndexes) {
      descriptionLines.push(lines[i].trim())
      consumed.add(i)
    }
  }

  // A heading line, and any setext underline beneath it, is structure.
  for (const h of headings) {
    consumed.add(h.index)
    const next = lines[h.index + 1]
    if (next && (SETEXT_1.test(next) || SETEXT_2.test(next))) consumed.add(h.index + 1)
  }
  if (playlistIndex !== null) {
    const below = lines[playlistIndex + 1]
    if (below && (SETEXT_1.test(below) || SETEXT_2.test(below))) consumed.add(playlistIndex + 1)
  }

  const sliceFor = (from: number, to: number) =>
    lines.slice(from, to).filter((_, k) => !consumed.has(from + k)).join('\n')

  const firstHeading = headings[0]?.index ?? lines.length
  const looseRaw = sliceFor(0, firstHeading)

  const journeys: ParsedJourneySection[] = headings.map((h, i) => {
    const to = headings[i + 1]?.index ?? lines.length
    const raw = sliceFor(h.index, to)
    return { title: h.title, raw, entries: parseReadingOrder(raw), source: h.source }
  })

  return {
    playlistName,
    description: descriptionLines.length ? descriptionLines.join(' ') : null,
    journeys,
    loose: parseReadingOrder(looseRaw),
    structured: headings.length > 0,
  }
}

/**
 * Is this paste worth importing as a playlist of journeys rather than as one
 * flat order?
 *
 * One heading and nothing else is just a titled list -- that is the existing
 * single-journey path and it is a better fit. Two or more named sections, or
 * one named section under a named playlist, is a playlist.
 */
export function isPlaylistShaped(doc: ParsedPlaylistDoc): boolean {
  const withEntries = doc.journeys.filter((j) => j.entries.length > 0)
  if (withEntries.length >= 2) return true
  return withEntries.length === 1 && doc.playlistName !== null
}
