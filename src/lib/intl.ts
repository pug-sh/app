import { i18n } from './language'

// Kept, since building a formatter takes about 45µs and every list row uses a few. One holds on to the language it was
// built in, so a new language builds another.
const kept = <Options, Format>(build: (locale: string, options: Options) => Format) => {
  const formats = new Map<string, Format>()
  return (options: Options) => {
    const key = JSON.stringify([i18n.locale, options])
    const found = formats.get(key)
    if (found) return found
    const made = build(i18n.locale, options)
    formats.set(key, made)
    return made
  }
}

// One holds on to its zone too, and the browser's can change while a tab is open, so the zone has to be named.
export const dateFormat = kept(
  (locale, options: Intl.DateTimeFormatOptions & { timeZone: string }) => new Intl.DateTimeFormat(locale, options),
)

/** Formats a date in the browser's zone, by printing its local time as UTC's. */
export const formatLocal = (d: Date, options: Intl.DateTimeFormatOptions) =>
  dateFormat({ ...options, timeZone: 'UTC' }).format(d.getTime() - d.getTimezoneOffset() * 60_000)

/** Gives a date or a time that stands alone its capital, since `Intl` writes them as within a sentence. */
export const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase(i18n.locale) + text.slice(1)

export const numberFormat = kept((locale, options: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, options))

/** Writes a count in full, its digits grouped as the language groups them: `1,150`. */
export const formatCount = (count: number) => numberFormat({}).format(count)

/** Writes a number with at most this many decimals: `2.3`. */
export const formatDecimal = (value: number, maximumFractionDigits: number) =>
  numberFormat({ maximumFractionDigits }).format(value)

/** Writes a number shortened to one decimal: `27.4K`. */
export const formatShort = (value: number) =>
  numberFormat({ notation: 'compact', maximumFractionDigits: 1 }).format(value)

const exactly = (digits: number) => ({
  minimumFractionDigits: digits,
  maximumFractionDigits: digits,
  useGrouping: false,
})

/** Writes a share of a hundred: `12.5%`. */
export const formatPercent = (share: number, digits = 0) => {
  // Rounded first: divided by 100, 1.15 (just under halfway) would print as 1.2%.
  const rounded = Number(share.toFixed(digits)) / 100
  return numberFormat({ style: 'percent', ...exactly(digits) }).format(rounded)
}

/** Writes a share as a rate: `27.4%`, and with two digits below 1%, or a few of many would read as nobody. */
export const formatRate = (share: number) =>
  numberFormat({
    style: 'percent',
    ...exactly(1),
    minimumSignificantDigits: 2,
    maximumSignificantDigits: 2,
    roundingPriority: 'morePrecision',
  }).format(share)

/** Writes a range of shares of a hundred, with one sign for both ends: `40.4–59.6%`. */
export const formatPercentRange = (from: number, to: number, digits = 0) =>
  `${numberFormat(exactly(digits)).format(Number(from.toFixed(digits)))}–${formatPercent(to, digits)}`

/**
 * Writes a growth of 0.023 as `+2.3%`: two digits, or all of a whole percent, so that a slow one never reads 0. The
 * most is `>999%`, since a growth from next to nothing has no end.
 */
export const formatGrowth = (growth: number) => {
  if (growth > 9.99) return `>${formatPercent(999)}`
  const text = numberFormat({
    style: 'percent',
    signDisplay: 'exceptZero',
    maximumFractionDigits: 0,
    maximumSignificantDigits: 2,
    roundingPriority: 'morePrecision',
  }).format(growth)
  // Intl writes a hyphen, and the change since the earlier period, which can follow in the same line, a minus.
  return text.replace('-', '−')
}

/** Writes a share of a hundred to a tenth. Only nothing at all reads 0: the smallest is `<0.1%`. */
export const formatShare = (share: number) =>
  share > 0 && share < 0.05 ? `<${formatPercent(0.1, 1)}` : formatPercent(share, 1)

/** Writes a length of time in one unit: `8 hours`. */
export const formatSpan = (count: number, unit: string) =>
  numberFormat({ style: 'unit', unit, unitDisplay: 'long' }).format(count)

const SPANS = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
] as const

/** Writes seconds in the largest unit that they fill: `2 hours`, or `90 minutes`. */
export const formatWholeSpan = (seconds: number) => {
  const [unit, size] = SPANS.find(([, size]) => seconds % size === 0) ?? (['second', 1] as const)
  return formatSpan(seconds / size, unit)
}

const agoFormat = kept(
  (locale, options: Intl.RelativeTimeFormatOptions) => new Intl.RelativeTimeFormat(locale, options),
)

/** Says how long ago: `4 weeks ago`. */
export const formatAgo = (count: number, unit: Intl.RelativeTimeFormatUnit) => agoFormat({}).format(-count, unit)

const listFormat = kept((locale, options: Intl.ListFormatOptions) => new Intl.ListFormat(locale, options))

/** Joins names as the language lists them: `filters and sort`, or `filters, breakdowns, and sort`. */
export const formatList = (names: string[]) => listFormat({}).format(names)

/** The same list in parts, to draw each name in an element of its own. */
export const listParts = (names: string[]) => listFormat({}).formatToParts(names)

/** What follows a full stop or a colon in a line: a space, or nothing in Chinese, whose own are as wide as a letter. */
export const sentenceGap = () => (i18n.locale === 'zh' ? '' : ' ')

/** What stands between two names: `, `, or `、` in Chinese. */
export const nameComma = () => (i18n.locale === 'zh' ? '、' : ', ')

/** Joins names as a choice between them: `Google or Okta`. */
export const formatChoice = (names: string[]) => listFormat({ type: 'disjunction' }).format(names)

/** Joins the parts of one length of time: `6 days 9 hours`. */
export const joinSpans = (parts: string[]) => listFormat({ type: 'unit', style: 'narrow' }).format(parts)

export const displayNames = kept((locale, options: Intl.DisplayNamesOptions) => new Intl.DisplayNames(locale, options))

/** The same names in English, which people type whatever language the app is in. */
export const englishNames = kept((_, options: Intl.DisplayNamesOptions) => new Intl.DisplayNames('en', options))
