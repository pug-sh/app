import { t } from '@lingui/core/macro'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { capitalized, dateFormat, formatLocal } from '@/lib/intl'
import { zonedCivil } from '@/lib/timezone'
import { wideLetters } from '@/lib/wide-letters'
import type { TextFont } from '@/theme/fonts'

// Bucket boundaries are computed server-side in the project's reporting timezone, so
// axis/tooltip labels must render in that same zone or a day bucket (e.g. IST midnight
// = 18:30 UTC the prior day) lands under the wrong date. A malformed/unknown zone throws
// in Intl, so fall back to UTC (mirrors the server's resolveEffectiveWindow) rather than
// crashing a tile.
export const fmtInZone = (d: Date, timeZone: string | undefined, opts: Intl.DateTimeFormatOptions): string => {
  if (!timeZone) return formatLocal(d, opts)
  try {
    return dateFormat({ ...opts, timeZone }).format(d)
  } catch {
    return dateFormat({ ...opts, timeZone: 'UTC' }).format(d)
  }
}

export const yearIn = (d: Date, timeZone: string | undefined) => fmtInZone(d, timeZone, { year: 'numeric' })

// Month + day, with the year appended only when it differs from now's in the same zone.
export const fmtDay = (d: Date, timeZone: string | undefined, now = new Date()): string => {
  const sameYear = yearIn(d, timeZone) === yearIn(now, timeZone)
  return fmtInZone(d, timeZone, { month: 'short', day: 'numeric', ...(!sameYear && { year: 'numeric' }) })
}

// fmtDay for a date `days` calendar days later in the reporting zone. Read off the civil date
// rather than an instant: elapsed ms drifts when that zone's clocks go back inside the span, and
// the wall clock it would rebuild doesn't exist in a zone that springs forward at midnight.
const fmtDayAfter = (d: Date, days: number, timeZone: string | undefined): string => {
  try {
    // oxlint-disable-next-line pug/format-in-one-place -- the browser's own zone
    const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone
    const c = zonedCivil(d, zone)
    const cal = new Date(Date.UTC(c.year, c.month - 1, c.day + days))
    const sameYear = yearIn(cal, 'UTC') === yearIn(new Date(), zone)
    return fmtInZone(cal, 'UTC', { month: 'short', day: 'numeric', ...(!sameYear && { year: 'numeric' }) })
  } catch {
    const shifted = new Date(d)
    shifted.setDate(shifted.getDate() + days)
    // A date that isn't one has no day to name, and Intl throws on it.
    return Number.isNaN(shifted.getTime()) ? '' : fmtDay(shifted, timeZone)
  }
}

/** A week by its first and its last day. */
export const formatWeek = (start: Date, timeZone?: string) =>
  `${fmtDay(start, timeZone)} – ${fmtDayAfter(start, 6, timeZone)}`

// True when the buckets don't all fall on one day in the reporting zone.
export const spansMultipleDays = (dates: readonly Date[], timeZone?: string): boolean => {
  const first = dates[0]
  if (!first) return false
  const day = fmtDay(first, timeZone)
  return dates.some(d => fmtDay(d, timeZone) !== day)
}

// withDay is required once the window crosses a day: the vendored axis drops a tick whose label it has
// already drawn, so a bare "16:00" at both ends loses the last one.
export const formatAxisDate = (d: Date, granularity: Granularity, timeZone?: string, withDay = false): string => {
  if (granularity === Granularity.HOUR) {
    const clock = fmtInZone(d, timeZone, { hour: '2-digit', minute: '2-digit', hour12: false })
    if (!withDay) return clock
    const day = fmtDay(d, timeZone)
    return `${day} ${clock}`
  }
  // The year in full: "Dec 26" is a day.
  if (granularity === Granularity.MONTH) return fmtInZone(d, timeZone, { month: 'short', year: 'numeric' })
  return fmtInZone(d, timeZone, { month: 'short', day: 'numeric' })
}

// Measured off Inter at text-xs: an all-digit clock ("00:00") runs 7.0px/char hinted and a short date
// ("May 22") 7.1, well above the 5 to 6 of a label with spaces. Fitting to the average overprints exactly
// the labels that are hardest to read, so this tracks the widest; the 16px gap absorbs the date's extra
// tenth, and the little more a date takes in another font a theme can name (label-fonts.test.ts). Re-measure on a
// face change (.claude/rules/typography.md).
const AXIS_LABEL_PX_PER_CHAR = 7.0
// All of text-xs.
const WIDE_LETTER_PX = 12
export const AXIS_LABEL_MIN_GAP_PX = 16

/** How wide a label at text-xs is, counted by its letters. */
export const axisLabelWidth = (label: string) =>
  label.length * AXIS_LABEL_PX_PER_CHAR + wideLetters(label) * (WIDE_LETTER_PX - AXIS_LABEL_PX_PER_CHAR)

const byGlyph = (groups: readonly (readonly [px: number, glyphs: string])[]): Record<string, number> =>
  Object.fromEntries(groups.flatMap(([px, glyphs]) => [...glyphs].map(glyph => [glyph, px])))

// Inter's advances at 12px, the larger of hinted and unhinted; unlisted ASCII gets the widest digit's. An upper
// bound: the y label column is sized off it, and a label wider than its column is clipped. Re-measure on a face change.
/* oxlint-disable lingui/no-unlocalized-strings -- lists of letters */
const Y_LABEL_GLYPH_PX: Record<string, number> = {
  ' ': 3.5,
  '1': 5,
  '.': 3.5,
  ',': 3.5,
  '%': 12,
  '@': 12,
  A: 8.5,
  C: 9,
  D: 9,
  G: 9,
  H: 9,
  K: 8.5,
  M: 11,
  N: 9.5,
  O: 9.5,
  Q: 9.5,
  U: 9,
  V: 8.5,
  W: 12.5,
  X: 8.5,
  Y: 8.5,
  m: 11,
  w: 10,
  ...byGlyph([
    [3.5, '\u00a0'],
    [5.5, 'г'],
    [6, 'зт–'],
    [7, 'авеёклсухчьэяГ«»'],
    [7.5, 'бдийнопрцЕЁЗ'],
    [8, 'ъБВРТУЬЯ'],
    [8.5, 'фАКХЧ'],
    [9, 'ыЛНПСЦЭ'],
    [9.5, 'мИЙО'],
    [10, 'жшДФЪ'],
    [10.5, 'щю'],
    [11, 'МЫ'],
    [11.5, 'Ш'],
    [12, 'ЖЩ'],
    [12.5, 'Ю'],
  ]),
}

// The same bound for every other font a theme can name: the widest any of them draws each, and one width for every
// digit. label-fonts.test.ts holds them all to it.
const OTHER_FONTS_GLYPH_PX = byGlyph([
  [3.5, " '|\u00a0"],
  [4, '!,.:;j'],
  [4.5, 'il'],
  [5, 'I[]'],
  [5.5, '"()f{}'],
  [6, '-/\\`rtг'],
  [6.5, '*szз'],
  [7, '?aавстхьэГ'],
  [7.5, '$+<>Fcekovxyбдеёклоучя–З'],
  [8, '0123456789EJLPSTZbdghnpqu~рцъБЕЁРТЬ'],
  [8.5, 'BRXY^ийнпВКХЯ«»'],
  [9, '=ACDKV_АЛСУЧЭ'],
  [9.5, '&GNOQUОПЦ'],
  [10, 'HмыДИЙНЪ'],
  [10.5, 'wжфюФ'],
  [11.5, '#%MшщМЫ'],
  [12, 'mЖ'],
  [12.5, '@WЮ'],
  [13.5, 'ШЩ'],
])
/* oxlint-enable lingui/no-unlocalized-strings */

const unlistedGlyphPx = (glyph: string) => {
  if (glyph <= '~') return 8
  // The rest is mostly emoji, drawn about 15px wide.
  return wideLetters(glyph) > 0 ? WIDE_LETTER_PX : 16
}

export const yAxisLabelWidth = (label: string, font: TextFont = 'inter') => {
  const widths = font === 'inter' ? Y_LABEL_GLYPH_PX : OTHER_FONTS_GLYPH_PX
  return [...label].reduce((width, glyph) => width + (widths[glyph] ?? unlistedGlyphPx(glyph)), 0)
}

// A label's width is worked out at 12px, but text-xs is rem, so the browser's font size setting scales it.
export const rootScale = () => (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16

// oxlint-disable-next-line pug/no-bare-text -- a CSS font
const labelFont = (weight: number) => `${weight} ${12 * rootScale()}px ${getComputedStyle(document.body).fontFamily}`

let ruler: CanvasRenderingContext2D | null | undefined

const widthIn = (weight: number, label: string) => {
  if (ruler === undefined) ruler = document.createElement('canvas').getContext('2d')
  if (!ruler) return yAxisLabelWidth(label) * rootScale()
  ruler.font = labelFont(weight)
  return ruler.measureText(label).width
}

// How wide a label in the plot is drawn, in text-xs font-medium.
export const labelWidth = (label: string) => widthIn(500, label)

export const boldLabelWidth = (label: string) => widthIn(700, label)

export const plainLabelWidth = (label: string) => widthIn(400, label)

export const plainLabelFont = () => labelFont(400)

/** The letters of a text as they are read. An accent stays with its letter, and a flag is one, not two. */
export function* lettersOf(text: string) {
  for (const { segment } of new Intl.Segmenter().segment(text)) yield segment
}

/** Cuts such a label to `room` px, or to nothing where not even its first letter fits. */
export const shorten = (text: string, room: number, widthOf = labelWidth) => {
  if (widthOf(text) <= room) return text
  let [kept, shortened] = ['', '']
  // From the start. From the end, an address of a thousand letters would be measured a thousand times.
  for (const letter of lettersOf(text)) {
    kept += letter
    const cut = `${kept.trimEnd()}…`
    if (widthOf(cut) > room) break
    shortened = cut
  }
  return shortened
}

// The vendored axis scores tick layouts on how even they look, never on whether the labels fit, and
// may take one more tick than asked, so neighbours could land closer than a label is wide. This picks
// the smallest constant stride (at most `maxTicks` ticks) whose labels clear each other at the
// positions they are drawn at.
export const pickAxisTicks = (labels: readonly string[], xs: readonly number[], maxTicks: number) => {
  const all = labels.map((_, i) => i)
  if (all.length <= 1) return all

  const clears = (picked: number[]) =>
    picked.every((index, k) => {
      if (k === 0) return true
      const prev = picked[k - 1]
      const room = (axisLabelWidth(labels[prev]) + axisLabelWidth(labels[index])) / 2 + AXIS_LABEL_MIN_GAP_PX
      return xs[index] - xs[prev] >= room
    })

  for (let stride = 1; stride < all.length; stride++) {
    const picked = all.filter(index => index % stride === 0)
    if (picked.length <= maxTicks && clears(picked)) return picked
  }
  return [0]
}

// The hover pill's ticker splits a label on spaces into a month column and a day column, and drops
// any third token: "Jul 22, 02:00" renders as "Jul 22,". Joining everything after the first with
// NBSP keeps it one token; it renders identically.
const asTickerLabel = (label: string) => {
  const [first, ...rest] = label.split(' ')
  return rest.length > 0 ? `${first} ${rest.join('\u00a0')}` : label
}

// A range already names its own months, so letting the ticker hoist the first one into the month
// column leaves "Jun  21 - Jun 27" split across two columns. One token keeps it in a single column.
const asWholeTickerLabel = (label: string) => label.replaceAll(' ', '\u00a0')

export const dayAndTime = (day: string, time: string) => t`${day}, ${time}`

export const formatTooltipDate = (d: Date, granularity: Granularity, timeZone?: string): string => {
  if (granularity === Granularity.HOUR) {
    const clock = fmtInZone(d, timeZone, { hour: '2-digit', minute: '2-digit', hour12: false })
    return asTickerLabel(dayAndTime(fmtDay(d, timeZone), clock))
  }

  if (granularity === Granularity.WEEK) {
    const first = fmtDay(d, timeZone)
    const last = fmtDayAfter(d, 6, timeZone)
    return asWholeTickerLabel(t`${first} - ${last}`)
  }

  if (granularity === Granularity.MONTH) {
    const sameYear = yearIn(d, timeZone) === yearIn(new Date(), timeZone)
    // Three tokens in Russian: «Декабрь 2025 г.».
    return asTickerLabel(capitalized(fmtInZone(d, timeZone, { month: 'long', ...(!sameYear && { year: 'numeric' }) })))
  }

  // Wrapped too: fmtDay appends the year outside the current one, and "Dec 15, 2025" is three tokens.
  return asTickerLabel(fmtDay(d, timeZone))
}

// A moment in a bucket, as only what the bucket's own formatTooltipDate label leaves out.
export const formatWithinBucket = (d: Date, start: Date, granularity: Granularity, timeZone?: string) => {
  if (d.getTime() === start.getTime()) return ''
  const clock = fmtInZone(d, timeZone, { hour: '2-digit', minute: '2-digit', hour12: false })
  const spansDays = granularity === Granularity.WEEK || granularity === Granularity.MONTH
  return spansDays ? dayAndTime(fmtDay(d, timeZone), clock) : clock
}

export const formatTooltipTitle = (d: Date, granularity: Granularity, timeZone?: string) => {
  if (granularity === Granularity.WEEK) return formatWeek(d, timeZone)
  if (granularity === Granularity.MONTH) return formatTooltipDate(d, granularity, timeZone)
  return capitalized(fmtInZone(d, timeZone, { weekday: 'short', month: 'short', day: 'numeric' }))
}

// The same for a row, which can be of another year and then says which.
export const formatRowDay = (d: Date, timeZone?: string) => {
  const year = yearIn(d, timeZone) === yearIn(new Date(), timeZone) ? undefined : 'numeric'
  return capitalized(fmtInZone(d, timeZone, { weekday: 'short', month: 'short', day: 'numeric', year }))
}
