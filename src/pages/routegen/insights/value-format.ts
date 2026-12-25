import { isFieldSet } from '@bufbuild/protobuf'
import {
  type VisualizationOptions,
  VisualizationOptions_YAxisFormat,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { compactNumber, shortenBy } from '@/lib/format'

// Plain and money print the two differently: 27.4K where room is short (the axis, the legend, the pie's centre, the
// map's key, a band's hover row), 27,412 in full.
export type Room = 'short' | 'full'

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
// Two decimals, or two significant digits where those keep more, so 0.004 doesn't read 0 and ticks 0.005 apart
// don't print alike.
const PRECISION = { maximumFractionDigits: 2, maximumSignificantDigits: 2, roundingPriority: 'morePrecision' } as const
const plain = new Intl.NumberFormat('en-US', PRECISION)
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat('en-US', { style: 'percent', ...PRECISION })

const DURATION_UNITS = [
  ['d', 86_400_000],
  ['h', 3_600_000],
  ['m', 60_000],
  ['s', 1000],
  ['ms', 1],
] as const

const largestUnit = (ms: number) => {
  const index = DURATION_UNITS.findIndex(([, size]) => ms >= size)
  return index === -1 ? DURATION_UNITS.length - 1 : index
}

// Rounding can carry into a larger unit (59.9996s is 1m), so the unit is picked again after it.
const formatDuration = (ms: number) => {
  const abs = Math.abs(ms)
  const step = DURATION_UNITS[largestUnit(abs) + 1]?.[1] ?? 1
  const rounded = Math.round(abs / step) * step
  if (rounded === 0) return '0s'
  const index = largestUnit(rounded)
  const [unit, size] = DURATION_UNITS[index]
  const whole = Math.floor(rounded / size)
  const text = `${ms < 0 ? '-' : ''}${number.format(whole)}${unit}`
  const next = DURATION_UNITS[index + 1]
  if (!next) return text
  const rest = Math.round((rounded - whole * size) / next[1])
  return rest > 0 ? `${text} ${rest}${next[0]}` : text
}

const BYTE_UNITS = [
  [1e12, ' TB'],
  [1e9, ' GB'],
  [1e6, ' MB'],
  [1e3, ' KB'],
] as const

// Rounded to whole bytes first, so 999.6 carries into 1 KB.
const formatBytes = (bytes: number) => {
  const whole = Math.round(bytes)
  return shortenBy(whole, BYTE_UNITS) ?? `${whole} B`
}

// At the currency's own decimals in full. Where room is short a whole amount drops its .00, and one that rounds to
// 1,000 or more shortens like Plain.
const money = (currency: string) => {
  const full = new Intl.NumberFormat('en-US', { style: 'currency', currency })
  const whole = new Intl.NumberFormat('en-US', { style: 'currency', currency, trailingZeroDisplay: 'stripIfInteger' })
  const short = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    notation: 'compact',
    maximumFractionDigits: 1,
  })
  const digits = full.resolvedOptions().maximumFractionDigits ?? 2
  return (value: number, room: Room) => {
    if (room === 'full') return full.format(value)
    const rounded = Number(value.toFixed(digits))
    return Math.abs(rounded) >= 1000 ? short.format(rounded) : whole.format(value)
  }
}

// compactNumber prints anything nearer zero than 1,000 in the browser's locale, so it gets only what it shortens.
const printPlain = (value: number, room: Room) =>
  room === 'short' && Math.abs(value) >= 1000 ? compactNumber(value) : plain.format(value)

// Total, so a format added to the proto fails the type check until it prints.
const PRINT: Record<VisualizationOptions_YAxisFormat, (value: number, room: Room) => string> = {
  [VisualizationOptions_YAxisFormat.UNSPECIFIED]: printPlain,
  [VisualizationOptions_YAxisFormat.NUMBER]: value => number.format(value),
  [VisualizationOptions_YAxisFormat.COMPACT]: value => compact.format(value),
  [VisualizationOptions_YAxisFormat.PERCENT]: value => percent.format(value),
  [VisualizationOptions_YAxisFormat.PERCENT_OF_HUNDRED]: value => percent.format(value / 100),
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

const fixedPrinters = new Map<string, (value: number, room: Room) => string>()

const fixedPrinter = (kind: VisualizationOptions_YAxisFormat, decimals: number) => {
  const key = `${kind}:${decimals}`
  const cached = fixedPrinters.get(key)
  if (cached) return cached
  const digits = { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
  const currency = CURRENCIES[kind]
  let print: (value: number, room: Room) => string
  if (currency) {
    const full = new Intl.NumberFormat('en-US', { style: 'currency', currency, ...digits })
    const short = new Intl.NumberFormat('en-US', { style: 'currency', currency, notation: 'compact', ...digits })
    print = (value, room) => {
      if (room === 'full') return full.format(value)
      const rounded = Number(value.toFixed(decimals))
      return Math.abs(rounded) >= 1000 ? short.format(rounded) : full.format(value)
    }
  } else if (kind === VisualizationOptions_YAxisFormat.COMPACT) {
    const f = new Intl.NumberFormat('en-US', { notation: 'compact', ...digits })
    print = value => f.format(value)
  } else if (kind === VisualizationOptions_YAxisFormat.NUMBER) {
    const f = new Intl.NumberFormat('en-US', digits)
    print = value => f.format(value)
  } else {
    const f = new Intl.NumberFormat('en-US', { style: 'percent', ...digits })
    const scale = kind === VisualizationOptions_YAxisFormat.PERCENT_OF_HUNDRED ? 100 : 1
    print = value => f.format(value / scale)
  }
  fixedPrinters.set(key, print)
  return print
}

const affix = (format: ValueFormat | undefined, text: string) => `${format?.prefix ?? ''}${text}${format?.suffix ?? ''}`

export const formatValue = (value: number, format: ValueFormat | undefined, room: Room) => {
  if (!Number.isFinite(value)) return '–'
  const kind = format?.kind ?? VisualizationOptions_YAxisFormat.UNSPECIFIED
  const decimals = format?.decimals
  const print =
    decimals !== undefined && takesDecimals(kind) ? fixedPrinter(kind, decimals) : (PRINT[kind] ?? printPlain)
  let text = print(format?.wholeSeconds ? Math.round(value) : value, room)
  // A negative the format rounds to nothing would read -0.
  if (/^-[^1-9]*$/.test(text)) text = text.slice(1)
  return affix(format, text)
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
  const digits = Math.max(2, ...values.filter(aligned).map(value => plain.format(value).split('.')[1]?.length ?? 0))
  const shared = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return values.map(value => (aligned(value) ? affix(format, shared.format(value)) : formatValue(value, format, room)))
}
