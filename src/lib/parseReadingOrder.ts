/**
 * Parse a pasted reading order into structured entries.
 *
 * Deliberately deterministic: no AI, no network. A line either parses into a
 * series name plus an issue reference, or it is returned unparsed for the user
 * to fix. Guessing is worse than flagging, because a wrong issue number in a
 * reading order is worse than no reading order at all.
 *
 * Matching parsed names against the real catalog happens separately, in SQL,
 * against the trigram indexes.
 */

export interface ParsedEntry {
  /** 1-based position in the pasted list, after dropping noise lines. */
  seq: number
  /** Raw line, kept so the UI can show what it came from. */
  raw: string
  /** Series title with ordinal/volume noise stripped, e.g. "Fantastic Four". */
  seriesName: string
  /** Volume year if the line carried one, e.g. 2015 from "(2015)". */
  volumeYear: number | null
  /** Volume ordinal if the line carried one, e.g. 3 from "Vol. 3". */
  volumeOrdinal: number | null
  /** Explicit issue numbers, expanded from ranges. Empty = whole series. */
  issueNumbers: string[]
  /** True when the line named no issue, i.e. "read all of it". */
  wholeSeries: boolean
  /** Set when the line could not be understood. */
  problem: string | null
}

const NOISE = [
  /^\s*$/,
  /^[-=*_#\s]+$/,
  /^(reading order|optional|essential|recommended|complete|notes?|sources?)\s*:?\s*$/i,
]

/** "1." / "1)" / "#1 -" list markers, and bullets. */
const LEADING_MARKER = /^\s*(?:[-*•●]|\(?\d{1,3}[.)])\s+/

/** A bare leading integer used as a list marker: "1 Books of Doom". */
const BARE_MARKER = /^(\d{1,3})\s+(?=\S)/

/**
 * Trailing format descriptors: "Graphic novel", "TPB", "Omnibus".
 *
 * These describe the edition, not the series, and dragging them into the
 * match query costs real score -- "Triumph and Torment Graphic novel" scored
 * 75% against the catalog's "Triumph and Torment GN".
 */
const EDITION_TAIL =
  /[\s,;:-]*\b(?:graphic novels?|gn|tpb|trade paperbacks?|hardcovers?|hc|omnibus|epic collection|collected editions?)\b\.?\s*$/i

/** "(2015)" or "(2015-2016)" — a 4-digit year in parens. */
const YEAR = /\((\d{4})(?:\s*[-–]\s*\d{2,4})?\)/

/** "Vol. 3" / "Volume 3" / "v3" — but not "Vol. 3: Subtitle" treated as issue. */
const VOLUME = /\b(?:vol(?:ume)?\.?|v)\s*(\d{1,2})\b/i

/**
 * Issue references at the end of a line:
 *   "#13", "#1-6", "#1–6", "#67-70, #500", "#1, 3, 5", "Annual #2"
 */
const ISSUE_BLOCK = /#\s*\d[\d.]*(?:\s*[-–]\s*\d[\d.]*)?(?:\s*,\s*#?\s*\d[\d.]*(?:\s*[-–]\s*\d[\d.]*)?)*/

/** Global twin of ISSUE_BLOCK, for finding every reference on one line. */
const ISSUE_BLOCK_G = new RegExp(ISSUE_BLOCK.source, 'g')

const RANGE_CAP = 500

function expandRange(a: string, b: string): string[] {
  const lo = Number(a), hi = Number(b)
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) return [a]
  if (hi - lo > RANGE_CAP) return [a]
  const out: string[] = []
  for (let n = lo; n <= hi; n++) out.push(String(n))
  return out
}

function parseIssueBlock(block: string): string[] {
  const out: string[] = []
  for (const part of block.split(',')) {
    const t = part.replace(/#/g, '').trim()
    if (!t) continue
    const range = t.match(/^(\d[\d.]*)\s*[-–]\s*(\d[\d.]*)$/)
    if (range) out.push(...expandRange(range[1], range[2]))
    else if (/^\d[\d.]*$/.test(t)) out.push(t)
  }
  return out
}

/**
 * Strip a trailing collected-edition subtitle, e.g. "Vol. 2: Shadows and
 * Secrets" -> "Darth Vader".
 *
 * Only safe when the line carried a volume ordinal. Plenty of real series
 * titles contain a colon ("Star Wars: Vader Down", "Marvel 2-In-One"), and
 * stripping those turns a one-shot into the wrong series entirely.
 */
function stripSubtitle(name: string, hadVolumeOrdinal: boolean): string {
  if (!hadVolumeOrdinal) return name.trim()
  return name.replace(/\s*:\s*[^:]+$/, '').trim()
}

/**
 * Does this paste number its lines with bare integers ("1 Books of Doom")?
 *
 * Decided across the whole document, never per line. Plenty of real series
 * start with a number -- "100 Bullets", "1602", "2000 AD", "4 Kids Walk Into
 * a Bank" -- so stripping a leading integer line by line would silently
 * mutilate them. A numbered list instead shows up as several lines whose
 * leading integers climb, starting at or near 1.
 */
function usesBareNumbering(lines: string[]): boolean {
  const leading: number[] = []
  for (const l of lines) {
    const m = l.match(BARE_MARKER)
    if (m) leading.push(Number(m[1]))
  }
  if (leading.length < 2) return false
  if (leading[0] > 2) return false
  let ascending = 0
  for (let i = 1; i < leading.length; i += 1) {
    if (leading[i] >= leading[i - 1]) ascending += 1
  }
  // Most of them must climb, and most lines must carry one, or this is a list
  // of titles that happen to begin with digits rather than a numbered list.
  return ascending >= leading.length - 2 && leading.length >= lines.length / 2
}

/**
 * Split a line that names more than one series, each with its own issues:
 *
 *   "Time Runs Out  Avengers #35-44, New Avengers #24-33"
 *
 * Crossover orders are written like this constantly. Parsed as one line it
 * becomes a nonsense title and silently loses the second series' issues.
 *
 * Each piece is the text running up to its own issue block. A leading arc
 * label is dropped at the last ':' or '/', because "Avengers / New Avengers:
 * Time Runs Out" describes the crossover, not the comic. Every piece still
 * goes to the user for confirmation, so a split that guesses slightly wrong
 * shows up as a row they can correct -- unlike the single mangled line, which
 * matched nothing at all.
 */
function splitCompound(line: string): { name: string; block: string }[] {
  const blocks = [...line.matchAll(ISSUE_BLOCK_G)]
  if (blocks.length < 2) return []

  const parts: { name: string; block: string }[] = []
  let cursor = 0
  for (const b of blocks) {
    const at = b.index!
    let name = line.slice(cursor, at)
    cursor = at + b[0].length

    name = name.replace(/^[\s,;/&]+|[\s,;/&-]+$/g, '')
    // Drop an arc label: keep what follows the last ':' or '/'.
    const cut = Math.max(name.lastIndexOf(':'), name.lastIndexOf('/'))
    if (cut >= 0 && name.slice(cut + 1).trim().length >= 2) name = name.slice(cut + 1)
    name = name.trim()
    if (!name) return []            // cannot name a piece: leave the line alone
    parts.push({ name, block: b[0] })
  }
  return parts
}

export function parseReadingOrder(text: string): ParsedEntry[] {
  const out: ParsedEntry[] = []
  let seq = 0

  const candidates = text.split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => !NOISE.some((re) => re.test(l)))
  const bareNumbered = usesBareNumbering(candidates)

  for (const rawLine of text.split(/\r?\n/)) {
    const raw = rawLine.trim()
    if (NOISE.some((re) => re.test(raw))) continue

    let line = raw.replace(LEADING_MARKER, '').trim()
    if (bareNumbered) line = line.replace(BARE_MARKER, '').trim()
    if (!line) continue

    const compound = splitCompound(line)
    if (compound.length >= 2) {
      for (const part of compound) {
        seq += 1
        let name = part.name
        const y = name.match(YEAR)
        if (y) name = name.replace(YEAR, ' ').trim()
        out.push({
          seq,
          raw,
          seriesName: name.replace(EDITION_TAIL, '').replace(/\s{2,}/g, ' ')
            .replace(/[\s,;:.–-]+$/, '').trim(),
          volumeYear: y ? Number(y[1]) : null,
          volumeOrdinal: null,
          issueNumbers: parseIssueBlock(part.block),
          wholeSeries: false,
          problem: null,
        })
      }
      continue
    }

    seq += 1

    // Pull the issue block off the end before touching anything else, so a
    // number inside a title ("Fantastic Four") is never mistaken for an issue.
    let issueNumbers: string[] = []
    const issueMatch = line.match(ISSUE_BLOCK)
    if (issueMatch) {
      issueNumbers = parseIssueBlock(issueMatch[0])
      line = (line.slice(0, issueMatch.index) + line.slice(issueMatch.index! + issueMatch[0].length)).trim()
    }

    const yearMatch = line.match(YEAR)
    const volumeYear = yearMatch ? Number(yearMatch[1]) : null
    if (yearMatch) line = line.replace(YEAR, ' ').trim()

    const volMatch = line.match(VOLUME)
    const volumeOrdinal = volMatch ? Number(volMatch[1]) : null
    if (volMatch) line = line.replace(VOLUME, ' ').trim()

    line = line.replace(EDITION_TAIL, '').trim()

    let seriesName = stripSubtitle(line, volumeOrdinal !== null)
      .replace(/\s{2,}/g, ' ')
      .replace(/[\s,;:.–-]+$/, '')
      .trim()

    let problem: string | null = null
    if (!seriesName) problem = 'No series name found on this line.'
    else if (seriesName.length < 2) problem = `Series name "${seriesName}" is too short to match.`

    out.push({
      seq,
      raw,
      seriesName,
      volumeYear,
      volumeOrdinal,
      issueNumbers,
      wholeSeries: issueNumbers.length === 0,
      problem,
    })
  }

  return out
}
