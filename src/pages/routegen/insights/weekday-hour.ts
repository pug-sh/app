import { isFieldSet } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { max, min, sum } from 'd3-array'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type WeekdayHour,
  type WeekdayHourResult,
  WeekdayHourSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { capitalized, dateFormat } from '@/lib/intl'
import type { ChartFigures } from './charts/figures'
import { dayAndTime } from './charts/helpers'
import { formatValue, type Room, type ValueFormat } from './value-format'

// One square: an hour of the week, such as Saturday from 18:00 to 19:00.
export type HourSquare = {
  title: string
  weekday: number
  hour: number
  // Its average, over as many such hours as the time range has. None while it has none.
  value?: number
  hours: number
  // How much of the event's colour it takes, in percent.
  shade?: number
}

// January 1, 2024, was a Monday.
const weekdayName = (weekday: number, weekdayStyle: 'long' | 'short') =>
  dateFormat({ weekday: weekdayStyle, timeZone: 'UTC' }).format(Date.UTC(2024, 0, weekday))

const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00`

const squareTitle = ({ weekday, hour }: WeekdayHour) => {
  const day = capitalized(weekdayName(weekday, 'long'))
  const start = clock(hour)
  const end = clock(hour + 1)
  return t`${day}, ${start} to ${end}`
}

// An average of counts reads whole from 10 on. Under that its decimals say something: 0.4 an hour is not 0.
export const formatHourly = (value: number, format: ValueFormat | undefined, room: Room) => {
  const plain =
    (format?.kind ?? VisualizationOptions_YAxisFormat.UNSPECIFIED) === VisualizationOptions_YAxisFormat.UNSPECIFIED
  return formatValue(plain && value >= 10 ? Math.round(value) : value, format, room)
}

// The lowest average keeps a trace of the colour, or it would read as an hour that isn't there. The bend keeps the
// middle of the scale from looking as busy as its top.
const shadeOf = (value: number, low: number, top: number) =>
  top === low ? 100 : Math.round(6 + 94 * ((value - low) / (top - low)) ** 1.15)

export const weekdayHour = (result: WeekdayHourResult, format?: ValueFormat) => {
  const counted = result.hours.filter(hour => isFieldSet(hour, WeekdayHourSchema.field.value))
  const low = min(counted, ({ value }) => value) ?? 0
  const top = max(counted, ({ value }) => value) ?? 0

  const squareOf = (hour: WeekdayHour): HourSquare => {
    const has = isFieldSet(hour, WeekdayHourSchema.field.value)
    return {
      title: squareTitle(hour),
      weekday: hour.weekday,
      hour: hour.hour,
      hours: hour.hourCount,
      value: has ? hour.value : undefined,
      shade: has ? shadeOf(hour.value, low, top) : undefined,
    }
  }
  const rows =
    counted.length === 0
      ? []
      : [1, 2, 3, 4, 5, 6, 7].map(weekday => ({
          day: capitalized(weekdayName(weekday, 'short')),
          squares: result.hours.filter(hour => hour.weekday === weekday).map(squareOf),
        }))

  // An hour that shares its place with another isn't the busiest, or the quietest.
  const named = (label: string, place: number) => {
    const [only, ...others] = counted.filter(({ value }) => value === place)
    if (top === low || others.length > 0) return []
    const when = dayAndTime(weekdayName(only.weekday, 'long'), clock(only.hour))
    const count = formatHourly(place, format, 'short')
    return [{ label, value: t`${when} (${count})` }]
  }
  const mean = sum(counted, ({ value, hourCount }) => value * hourCount) / sum(counted, ({ hourCount }) => hourCount)
  const figures: ChartFigures = {
    headline: formatHourly(mean, format, 'short'),
    unit: t`per hour`,
    stats: [...named(t`busiest`, top), ...named(t`quietest`, low)],
  }
  return { rows, figures }
}
