import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { compactNumber, shortenBy } from '@/lib/format'

// Only Plain prints the two differently: 27.4K where room is short (the axis, the legend, the pie's centre), 27,412
// in full.
type Room = 'short' | 'full'

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const plain = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 })
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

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

const print = (value: number, format: VisualizationOptions_YAxisFormat | undefined, room: Room) => {
  switch (format) {
    case VisualizationOptions_YAxisFormat.NUMBER:
      return number.format(value)
    case VisualizationOptions_YAxisFormat.COMPACT:
      return compact.format(value)
    case VisualizationOptions_YAxisFormat.PERCENT:
      return `${(value * 100).toFixed(1)}%`
    case VisualizationOptions_YAxisFormat.PERCENT_OF_HUNDRED:
      return `${value.toFixed(1)}%`
    case VisualizationOptions_YAxisFormat.DURATION_MS:
      return formatDuration(value)
    case VisualizationOptions_YAxisFormat.DURATION_SECONDS:
      return formatDuration(value * 1000)
    case VisualizationOptions_YAxisFormat.DURATION_MINUTES:
      return formatDuration(value * 60_000)
    case VisualizationOptions_YAxisFormat.DURATION_HOURS:
      return formatDuration(value * 3_600_000)
    case VisualizationOptions_YAxisFormat.SIZE_BYTES:
      return formatBytes(value)
    default:
      // compactNumber prints anything nearer zero than 1,000 in the browser's locale, so it gets only what it shortens.
      return room === 'short' && Math.abs(value) >= 1000 ? compactNumber(value) : plain.format(value)
  }
}

export const formatValue = (value: number, format: VisualizationOptions_YAxisFormat | undefined, room: Room) => {
  if (!Number.isFinite(value)) return '–'
  const text = print(value, format, room)
  // A negative the format rounds to nothing would read -0.
  return /^-[^1-9]*$/.test(text) ? text.slice(1) : text
}
