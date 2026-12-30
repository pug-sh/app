import type { MessageInitShape } from '@bufbuild/protobuf'
import type { RecordingFilterSchema } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { replaceUrlIfChanged, setOrDelete, TIME_FROM_PARAM, TIME_TO_PARAM } from '@/hooks/use-filter-query-params'
import { TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { toProtoTimeRange } from '@/lib/timestamp'

export type ReplayFilters = {
  time?: TimeRange
  rage?: boolean
  dead?: boolean
  // At least this long, in seconds.
  duration?: number
  // A part of the address of any page they opened.
  page?: string
  // A distinct ID.
  user?: string
}

// A preset goes by its name, so that a link to the last 7 days stays that.
const PRESET_PARAM = 'last'

const dateOf = (text: string | null) => (text ? new Date(Number(text)) : new Date(Number.NaN))

const timeIn = (params: URLSearchParams): TimeRange | undefined => {
  const preset = TIME_RANGE_PRESETS.find(({ label }) => label === params.get(PRESET_PARAM))
  if (preset) return { ...preset.resolve(), label: preset.label }
  const [from, to] = [dateOf(params.get(TIME_FROM_PARAM)), dateOf(params.get(TIME_TO_PARAM))]
  // Never true of a date that isn't one.
  return from <= to ? { from, to } : undefined
}

export const readFilters = (search = window.location.search): ReplayFilters => {
  const params = new URLSearchParams(search)
  const duration = Number(params.get('min'))
  return {
    time: timeIn(params),
    rage: params.get('rage') === '1',
    dead: params.get('dead') === '1',
    duration: Number.isInteger(duration) && duration > 0 ? duration : undefined,
    page: params.get('page')?.trim() || undefined,
    user: params.get('user')?.trim() || undefined,
  }
}

export const writeFilters = ({ time, rage, dead, duration, page, user }: ReplayFilters) => {
  const url = new URL(window.location.href)
  const dates = time?.label ? undefined : time
  setOrDelete(url, PRESET_PARAM, time?.label)
  setOrDelete(url, TIME_FROM_PARAM, dates && String(dates.from.getTime()))
  setOrDelete(url, TIME_TO_PARAM, dates && String(dates.to.getTime()))
  setOrDelete(url, 'rage', rage ? '1' : undefined)
  setOrDelete(url, 'dead', dead ? '1' : undefined)
  setOrDelete(url, 'min', duration ? String(duration) : undefined)
  setOrDelete(url, 'page', page)
  setOrDelete(url, 'user', user)
  replaceUrlIfChanged(url)
}

export const isFiltered = ({ time, rage, dead, duration, page, user }: ReplayFilters) =>
  !!(time || rage || dead || duration || page || user)

export const filterRequest = (
  { time, rage, dead, duration, page, user }: ReplayFilters,
  includeBots: boolean,
): MessageInitShape<typeof RecordingFilterSchema> => ({
  timeRange: toProtoTimeRange(time),
  rageClicked: !!rage,
  deadClicked: !!dead,
  minDuration: duration ? { seconds: BigInt(duration) } : undefined,
  pageContains: page,
  distinctId: user,
  includeBots,
})
