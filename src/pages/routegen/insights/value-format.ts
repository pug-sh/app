import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { compactNumber } from '@/lib/format'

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

export const formatValue = (value: number, format: VisualizationOptions_YAxisFormat | undefined, room: Room) => {
  if (!Number.isFinite(value)) return '–'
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
    default:
      // compactNumber shortens only from 1,000 up, and prints anything below in the browser's locale.
      return room === 'short' && value >= 1000 ? compactNumber(value) : plain.format(value)
  }
}
