import { create } from '@bufbuild/protobuf'
import { NestedTotalSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

/** One row of nested totals: the values down to it, and what they come to. */
export const nested = (breakdownValues: string[], total: number, isOthers = false) =>
  create(NestedTotalSchema, { breakdownValues, total, isOthers })

/** A thousand by channel, then by campaign. Direct has no campaign, and Social just one. */
export const CHANNELS = [
  nested([], 1000),
  nested(['Email'], 500),
  nested(['Email', 'spring'], 300),
  nested(['Email', 'winter'], 150),
  nested(['Email', '$others'], 50, true),
  nested(['Direct'], 300),
  nested(['Direct', ''], 300),
  nested(['Social'], 150),
  nested(['Social', 'launch'], 150),
  nested(['$others'], 50, true),
]

/** What was given back is more than what came in: all of it, or in one channel alone. */
export const REFUNDS = [
  nested([], 100),
  nested(['Email'], 130),
  nested(['Email', 'spring'], 160),
  nested(['Email', 'winter'], -30),
  nested(['Direct'], -30),
  nested(['Direct', ''], -30),
]
