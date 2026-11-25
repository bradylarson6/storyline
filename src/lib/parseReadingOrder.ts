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

/** "(2015)" or "(2015-2016)" — a 4-digit year in parens. */
const YEAR = /\((\d{4})(?:\s*[-–]\s*\d{2,4})?\)/

/** "Vol. 3" / "Volume 3" / "v3" — but not "Vol. 3: Subtitle" treated as issue. */
const VOLUME = /\b(?:vol(?:ume)?\.?|v)\s*(\d{1,2})\b/i

/**
 * Issue references at the end of a line:
 *   "#13", "#1-6", "#1–6", "#67-70, #500", "#1, 3, 5", "Annual #2"
 */
const ISSUE_BLOCK = /#\s*\d[\d.]*(?:\s*[-–]\s*\d[\d.]*)?(?:\s*,\s*#?\s*\d[\d.]*(?:\s*[-–]\s*\d[\d.]*)?)*/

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

export function parseReadingOrder(text: string): ParsedEntry[] {
  const out: ParsedEntry[] = []
  let seq = 0

  for (const rawLine of text.split(/\r?\n/)) {
    const raw = rawLine.trim()
    if (NOISE.some((re) => re.test(raw))) continue

    let line = raw.replace(LEADING_MARKER, '').trim()
    if (!line) continue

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
