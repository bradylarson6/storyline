/**
 * Cover art policy.
 *
 * We have exactly one source of real cover art that is free and legal to
 * hotlink: Open Library, keyed by a VERIFIED ISBN-13. There is no official
 * Marvel cover API (developer.marvel.com is gone) and Comic Vine's terms
 * forbid reproducing its data elsewhere.
 *
 * So: a record either has a real cover from a verified ISBN, or it gets a
 * generated typographic cover. We never ship a fake "artwork" image and we
 * never pretend a placeholder is the real thing.
 */

const OL = 'https://covers.openlibrary.org/b/isbn'

/**
 * `default=false` makes Open Library 404 instead of returning a blank 1x1 GIF,
 * which is what lets <img onError> fall back to the generated cover.
 */
export function openLibraryCover(isbn13: string | null | undefined, size: 'S' | 'M' | 'L' = 'L') {
  if (!isbn13) return null
  const clean = isbn13.replace(/[^0-9Xx]/g, '')
  if (clean.length !== 13) return null
  return `${OL}/${clean}-${size}.jpg?default=false`
}

export function isbnIsWellFormed(isbn13: string | null | undefined): boolean {
  if (!isbn13) return false
  const d = isbn13.replace(/[^0-9]/g, '')
  if (d.length !== 13) return false
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10 === Number(d[12])
}
