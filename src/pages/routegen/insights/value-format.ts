import { isFieldSet } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import {
  type VisualizationOptions,
  VisualizationOptions_YAxisFormat,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { compactNumber, losesFigures } from '@/lib/format'
import {
  formatCount,
  formatDecimal,
  formatPercent,
  formatRate,
  formatShare,
  formatShort,
  numberFormat,
} from '@/lib/intl'

// Plain and money print the two differently: 27.4K where room is short (the axis, the legend, the pie's centre, the
// map's key, a band's hover row), 27,412 in full.
export type Room = 'short' | 'full'

// Two decimals, or two significant digits where those keep more, so 0.004 doesn't read 0 and ticks 0.005 apart
// don't print alike.
const PRECISION = { maximumFractionDigits: 2, maximumSignificantDigits: 2, roundingPriority: 'morePrecision' } as const
const plain = (value: number) => numberFormat(PRECISION).format(value)
const percent = (value: number) => numberFormat({ style: 'percent', ...PRECISION }).format(value)

// Each unit prints with what is left over in the next one.
const DURATION_UNITS = [
  { size: 86_400_000, print: (days: string, hours: number) => (hours > 0 ? t`${days}d ${hours}h` : t`${days}d`) },
  {
    size: 3_600_000,
    print: (hours: string, minutes: number) => (minutes > 0 ? t`${hours}h ${minutes}m` : t`${hours}h`),
  },
  {
    size: 60_000,
    print: (minutes: string, seconds: number) => (seconds > 0 ? t`${minutes}m ${seconds}s` : t`${minutes}m`),
  },
  { size: 1000, print: (seconds: string, ms: number) => (ms > 0 ? t`${seconds}s ${ms}ms` : t`${seconds}s`) },
  { size: 1, print: (ms: string) => t`${ms}ms` },
]

const largestUnit = (ms: number) => {
  const index = DURATION_UNITS.findIndex(({ size }) => ms >= size)
  return index === -1 ? DURATION_UNITS.length - 1 : index
}

// Rounding can carry into a larger unit (59.9996s is 1m), so the unit is picked again after it.
const formatDuration = (ms: number) => {
  const abs = Math.abs(ms)
  const step = DURATION_UNITS[largestUnit(abs) + 1]?.size ?? 1
  const rounded = Math.round(abs / step) * step
  if (rounded === 0) return t`0s`
  const index = largestUnit(rounded)
  const { size, print } = DURATION_UNITS[index]
  const whole = Math.floor(rounded / size)
  const next = DURATION_UNITS[index + 1]
  return print(formatCount(ms < 0 ? -whole : whole), next ? Math.round((rounded - whole * size) / next.size) : 0)
}

const BYTE_UNITS = [
  { size: 1e12, print: (size: string) => t`${size} TB` },
  { size: 1e9, print: (size: string) => t`${size} GB` },
  { size: 1e6, print: (size: string) => t`${size} MB` },
  { size: 1e3, print: (size: string) => t`${size} KB` },
]

// Rounded to whole bytes first, so 999.6 carries into 1 KB. Rounding can fill the unit it was picked for too (999.96 KB
// is 1 MB), so the unit is picked again after it.
const formatBytes = (bytes: number) => {
  const whole = Math.round(bytes)
  const abs = Math.abs(whole)
  const first = BYTE_UNITS.find(({ size }) => abs >= size)
  if (!first) return t`${whole} B`
  const step = first.size / 10
  const rounded = Math.round(abs / step) * step
  const { size, print } = BYTE_UNITS.find(({ size }) => rounded >= size) ?? first
  return print(formatDecimal((Math.sign(whole) * rounded) / size, 1))
}

// At the currency's own decimals in full. Where room is short a whole amount drops its .00, and one that rounds to
// 1,000 or more shortens like Plain.
const money = (currency: string) => (value: number, room: Room) => {
  const inCurrency = { style: 'currency', currency } as const
  const full = numberFormat(inCurrency)
  if (room === 'full') return full.format(value)
  const rounded = Number(value.toFixed(full.resolvedOptions().maximumFractionDigits))
  if (Math.abs(rounded) < 1000)
    return numberFormat({ ...inCurrency, trailingZeroDisplay: 'stripIfInteger' }).format(value)
  return numberFormat({ ...inCurrency, notation: 'compact', maximumFractionDigits: 1 }).format(rounded)
}

// All of its decimals, so that a column's numbers line up, and more nearer zero, or 0.004 would read as nothing. Where
// room is short it shortens from 1,000.
const inColumn = (value: number, unit: Intl.NumberFormatOptions, digits: number, room: Room) => {
  // What adding up leaves of 0, as in 0.1 + 0.2 - 0.3, is 0.
  const amount = Number(value.toFixed(9)) || 0
  const rounded = Number(amount.toFixed(digits))
  if (room === 'short' && Math.abs(rounded) >= 1000) {
    return numberFormat({ ...unit, notation: 'compact', maximumFractionDigits: 1 }).format(rounded)
  }
  // PRECISION's rule for this prints 0.80 as 0.8.
  if (losesFigures(amount, digits)) {
    return numberFormat({ ...unit, maximumSignificantDigits: 2 }).format(amount)
  }
  return numberFormat({ ...unit, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount)
}

/** An amount of money, or of whatever a project adds up where nothing names a currency. */
export const formatAmount = (value: number, currency: string | undefined, room: Room) => {
  if (!currency) return inColumn(value, {}, 2, room)
  const unit = { style: 'currency', currency } as const
  return inColumn(value, unit, numberFormat(unit).resolvedOptions().maximumFractionDigits ?? 2, room)
}

/** How often something happens per person. "0.0" beside "0.46" would read as a few that were rounded away. */
export const formatTimes = (value: number, room: Room) =>
  room === 'full' || value === 0 ? plain(value) : inColumn(value, {}, 1, room)

/** A share in a table's cell: whole, and to a tenth below 1%, or the few who did something would read as nobody. */
export const shareInCell = (share: number) => (share > 0 && share < 0.95 ? formatShare(share) : formatPercent(share))

// compactNumber prints anything nearer zero than 1,000 with a third decimal, so it gets only what it shortens.
const printPlain = (value: number, room: Room) =>
  room === 'short' && Math.abs(value) >= 1000 ? compactNumber(value) : plain(value)

// Total, so a format added to the proto fails the type check until it prints.
const PRINT: Record<VisualizationOptions_YAxisFormat, (value: number, room: Room) => string> = {
  [VisualizationOptions_YAxisFormat.UNSPECIFIED]: printPlain,
  [VisualizationOptions_YAxisFormat.NUMBER]: value => formatDecimal(value, 2),
  [VisualizationOptions_YAxisFormat.COMPACT]: formatShort,
  [VisualizationOptions_YAxisFormat.PERCENT]: percent,
  [VisualizationOptions_YAxisFormat.PERCENT_OF_HUNDRED]: value => percent(value / 100),
  [VisualizationOptions_YAxisFormat.DURATION_MS]: value => formatDuration(value),
  [VisualizationOptions_YAxisFormat.DURATION_SECONDS]: value => formatDuration(value * 1000),
  [VisualizationOptions_YAxisFormat.DURATION_MINUTES]: value => formatDuration(value * 60_000),
  [VisualizationOptions_YAxisFormat.DURATION_HOURS]: value => formatDuration(value * 3_600_000),
  [VisualizationOptions_YAxisFormat.SIZE_BYTES]: value => formatBytes(value),
  [VisualizationOptions_YAxisFormat.CURRENCY_USD]: money('USD'),
  [VisualizationOptions_YAxisFormat.CURRENCY_EUR]: money('EUR'),
  [VisualizationOptions_YAxisFormat.CURRENCY_GBP]: money('GBP'),
  [VisualizationOptions_YAxisFormat.CURRENCY_INR]: money('INR'),
  [VisualizationOptions_YAxisFormat.CURRENCY_JPY]: money('JPY'),
}

// A tile's format: its unit, with fixed decimals where it takes them and text around every value.
export type ValueFormat = {
  kind: VisualizationOptions_YAxisFormat
  decimals?: number
  prefix?: string
  suffix?: string
  // For an average length in seconds, whose milliseconds say nothing. No tile sets it.
  wholeSeconds?: boolean
  // Leaves the decimals off an axis' whole numbers: 25%, beside a line that reads 19.7%. No tile sets it.
  wholeTicks?: boolean
  // For a share of people, which reads 27.4%. An axis has the digits its ticks need. No tile sets it.
  isRate?: boolean
}

// As a clock shows it, and the Overview: with only whole minutes from an hour on, and whole hours from a day on.
const clockSeconds = (value: number) => {
  const seconds = Math.round(value)
  if (seconds >= 86_400) return seconds - (seconds % 3600)
  return seconds >= 3600 ? seconds - (seconds % 60) : seconds
}

// An unset decimals reads 0 off the message, so presence decides Auto.
export const tileDecimals = (viz: VisualizationOptions | undefined) =>
  viz && isFieldSet(viz, VisualizationOptionsSchema.field.decimals) ? viz.decimals : undefined

export const tileValueFormat = (viz: VisualizationOptions | undefined): ValueFormat | undefined =>
  viz && { kind: viz.yAxisFormat, decimals: tileDecimals(viz), prefix: viz.prefix, suffix: viz.suffix }

export const CURRENCIES: Partial<Record<VisualizationOptions_YAxisFormat, string>> = {
  [VisualizationOptions_YAxisFormat.CURRENCY_USD]: 'USD',
  [VisualizationOptions_YAxisFormat.CURRENCY_EUR]: 'EUR',
  [VisualizationOptions_YAxisFormat.CURRENCY_GBP]: 'GBP',
  [VisualizationOptions_YAxisFormat.CURRENCY_INR]: 'INR',
  [VisualizationOptions_YAxisFormat.CURRENCY_JPY]: 'JPY',
}

// The kinds whose digits a fixed decimals setting replaces; Plain, durations and sizes keep their own.
export const takesDecimals = (kind: VisualizationOptions_YAxisFormat) =>
  kind === VisualizationOptions_YAxisFormat.NUMBER ||
  kind === VisualizationOptions_YAxisFormat.COMPACT ||
  kind === VisualizationOptions_YAxisFormat.PERCENT ||
  kind === VisualizationOptions_YAxisFormat.PERCENT_OF_HUNDRED ||
  kind in CURRENCIES

const printFixed = (value: number, room: Room, kind: VisualizationOptions_YAxisFormat, decimals: number) => {
  const digits = { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
  const currency = CURRENCIES[kind]
  if (currency) {
    const options = { style: 'currency', currency, ...digits } as const
    const rounded = Number(value.toFixed(decimals))
    if (room === 'full' || Math.abs(rounded) < 1000) return numberFormat(options).format(value)
    return numberFormat({ ...options, notation: 'compact' }).format(rounded)
  }
  if (kind === VisualizationOptions_YAxisFormat.COMPACT) {
    return numberFormat({ notation: 'compact', ...digits }).format(value)
  }
  if (kind === VisualizationOptions_YAxisFormat.NUMBER) return numberFormat(digits).format(value)
  // Rounded before it is divided, as formatPercent does it, or 12.35 would print 12.4% here and 12.3% there.
  const share =
    kind === VisualizationOptions_YAxisFormat.PERCENT_OF_HUNDRED ? Number(value.toFixed(decimals)) / 100 : value
  return numberFormat({ style: 'percent', ...digits }).format(share)
}

const affix = (format: ValueFormat | undefined, text: string) => `${format?.prefix ?? ''}${text}${format?.suffix ?? ''}`

export const formatValue = (value: number, format: ValueFormat | undefined, room: Room) => {
  if (!Number.isFinite(value)) return '–'
  if (format?.isRate) return formatRate(value)
  const kind = format?.kind ?? VisualizationOptions_YAxisFormat.UNSPECIFIED
  const decimals = format?.decimals
  const shown = format?.wholeSeconds ? clockSeconds(value) : value
  let text =
    decimals !== undefined && takesDecimals(kind)
      ? printFixed(shown, room, kind, decimals)
      : (PRINT[kind] ?? printPlain)(shown, room)
  // A negative the format rounds to nothing would read -0.
  if (/^-[^1-9]*$/.test(text)) text = text.slice(1)
  return affix(format, text)
}

export const formatAxisValue = (value: number, format: ValueFormat | undefined) => {
  if (format?.isRate) return percent(value)
  return formatValue(
    value,
    format?.wholeTicks && Number.isInteger(value) ? { ...format, decimals: 0 } : format,
    'short',
  )
}

// Values printed side by side share one precision in Plain, at least two decimals, so 36.5 doesn't sit beside 31.98.
// Plain keeps its own digits nearer zero than 0.01, and where room is short, from 1,000.
export const formatValues = (values: number[], format: ValueFormat | undefined, room: Room) => {
  const isPlain =
    (format?.kind ?? VisualizationOptions_YAxisFormat.UNSPECIFIED) === VisualizationOptions_YAxisFormat.UNSPECIFIED
  if (!isPlain || values.every(value => Number.isInteger(value) || Number.isNaN(value)))
    return values.map(value => formatValue(value, format, room))
  const aligned = (value: number) => {
    const abs = Math.abs(value)
    return Number.isFinite(value) && abs >= 0.01 && !(room === 'short' && abs >= 1000)
  }
  const decimals = (value: number) =>
    numberFormat(PRECISION)
      .formatToParts(value)
      .find(({ type }) => type === 'fraction')?.value.length ?? 0
  const digits = Math.max(2, ...values.filter(aligned).map(decimals))
  const shared = numberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits })
  return values.map(value => (aligned(value) ? affix(format, shared.format(value)) : formatValue(value, format, room)))
}
