import type { Message, MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import {
  Granularity,
  type NewAndLostPeriodSchema,
  type NewAndLostResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'

export type NewAndLostAnswer = Exclude<MessageInitShape<typeof NewAndLostResultSchema>, Message>
type Period = Exclude<MessageInitShape<typeof NewAndLostPeriodSchema>, Message>

/** How many were new, came back, stayed and were lost in the day, week or month from `start` on. One that isn't over
 * has no number of lost people. */
export const periodFrom = (
  start: string,
  [newCount, backCount, stayedCount, lostCount]: [number, number, number, number?],
): Period => ({
  time: timestampFromDate(new Date(start)),
  newCount: BigInt(newCount),
  backCount: BigInt(backCount),
  stayedCount: BigInt(stayedCount),
  ...(lostCount !== undefined && { lostCount: BigInt(lostCount) }),
})

/** Four weeks of an app that has been there since May, in UTC. The last one is still running. */
export const WEEKS: NewAndLostAnswer = {
  granularity: Granularity.WEEK,
  historyStartTime: timestampFromDate(new Date('2026-05-04T09:30:00Z')),
  periods: [
    periodFrom('2026-11-29T00:00:00Z', [330, 55, 930, 310]),
    periodFrom('2026-12-06T00:00:00Z', [440, 60, 1000, 315]),
    periodFrom('2026-12-13T00:00:00Z', [500, 60, 1200, 300]),
    periodFrom('2026-12-20T00:00:00Z', [270, 35, 815]),
  ],
}

/** The same with other periods. */
export const answerWith = (granularity: Granularity, periods: Period[]): NewAndLostAnswer => ({
  ...WEEKS,
  granularity,
  periods,
})
