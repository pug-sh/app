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

export const numberFormat = kept((locale, options: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, options))

/** Writes a count in full, its digits grouped as the language groups them: `1,150`. */
export const formatCount = (count: number) => numberFormat({}).format(count)

/** Writes a number with at most this many decimals: `2.3`. */
export const formatDecimal = (value: number, maximumFractionDigits: number) =>
  numberFormat({ maximumFractionDigits }).format(value)

/** Writes a length of time in one unit: `8 hours`. */
export const formatSpan = (count: number, unit: string) =>
  numberFormat({ style: 'unit', unit, unitDisplay: 'long' }).format(count)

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

/** Joins names as a choice between them: `Google or Okta`. */
export const formatChoice = (names: string[]) => listFormat({ type: 'disjunction' }).format(names)

/** Joins the parts of one length of time: `6 days 9 hours`. */
export const joinSpans = (parts: string[]) => listFormat({ type: 'unit', style: 'narrow' }).format(parts)

export const displayNames = kept((locale, options: Intl.DisplayNamesOptions) => new Intl.DisplayNames(locale, options))
