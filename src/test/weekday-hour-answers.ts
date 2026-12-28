import type { Message, MessageInitShape } from '@bufbuild/protobuf'
import type { WeekdayHourResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

export type WeekdayHourAnswer = Exclude<MessageInitShape<typeof WeekdayHourResultSchema>, Message>

/** The 168 hours of a week from Monday 0:00, each with this average, or none where it says undefined. */
export const weekOf = (
  value: (weekday: number, hour: number) => number | undefined,
  hourCount: (weekday: number, hour: number) => number = () => 8,
): WeekdayHourAnswer => ({
  hours: Array.from({ length: 168 }, (_, at) => {
    const weekday = Math.floor(at / 24) + 1
    const hour = at % 24
    const average = value(weekday, hour)
    return { weekday, hour, value: average, hourCount: average === undefined ? 0 : hourCount(weekday, hour) }
  }),
})

/** Eight weeks of a site with its peak on Sunday at 1:00 and its low on Tuesday at 11:00. */
export const EIGHT_WEEKS = weekOf((weekday, hour) => {
  if (weekday === 7 && hour === 1) return 199.25
  if (weekday === 2 && hour === 11) return 58.5
  return 110 + 45 * Math.cos(((hour - 1) / 24) * 2 * Math.PI) + (weekday > 5 ? 20 : 0)
})
