import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { RollingRange } from '@/api/genproto/common/v1/rolling_range_pb'
import { i18n } from './language'

// The ranges that move along, by the name a picker's preset has as its id (date-presets.ts). A link to a chart keeps the
// name, and the server works its dates out as this app does.
/* oxlint-disable lingui/no-unlocalized-strings -- ids, which presetName words */
const RANGES: { label: string; range: RollingRange; always: MessageDescriptor }[] = [
  { label: 'Last 24 hours', range: RollingRange.LAST_24_HOURS, always: msg`Always the last 24 hours` },
  { label: 'Today', range: RollingRange.TODAY, always: msg`Always today` },
  { label: 'Yesterday', range: RollingRange.YESTERDAY, always: msg`Always yesterday` },
  { label: 'Last 7 days', range: RollingRange.LAST_7_DAYS, always: msg`Always the last 7 days` },
  { label: 'Last 14 days', range: RollingRange.LAST_14_DAYS, always: msg`Always the last 14 days` },
  { label: 'Last 30 days', range: RollingRange.LAST_30_DAYS, always: msg`Always the last 30 days` },
  { label: 'Last 3 months', range: RollingRange.LAST_3_MONTHS, always: msg`Always the last 3 months` },
  { label: 'Last 6 months', range: RollingRange.LAST_6_MONTHS, always: msg`Always the last 6 months` },
  { label: 'Last 12 months', range: RollingRange.LAST_12_MONTHS, always: msg`Always the last 12 months` },
  { label: 'This week', range: RollingRange.THIS_WEEK, always: msg`Always this week` },
  { label: 'Last week', range: RollingRange.LAST_WEEK, always: msg`Always last week` },
  { label: 'This month', range: RollingRange.THIS_MONTH, always: msg`Always this month` },
  { label: 'Last month', range: RollingRange.LAST_MONTH, always: msg`Always last month` },
  { label: 'This year', range: RollingRange.THIS_YEAR, always: msg`Always this year` },
]
/* oxlint-enable lingui/no-unlocalized-strings */

const byRange = (range: RollingRange) => RANGES.find(named => named.range === range)

export const rollingRange = (label: string | undefined) => RANGES.find(named => named.label === label)?.range

export const rollingLabel = (range: RollingRange) => byRange(range)?.label

/** What a link to a chart says of dates that move along. */
export const alwaysRange = (range: RollingRange) => {
  const named = byRange(range)
  return named && i18n._(named.always)
}
