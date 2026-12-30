import { create } from '@bufbuild/protobuf'
import { NestedTotalSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

/** One row of nested totals: the values down to it, and what they come to. */
export const nested = (breakdownValues: string[], total: number, isOthers = false) =>
  create(NestedTotalSchema, { breakdownValues, total, isOthers })

/** A thousand by country, then by city. France has no city, and Norway just one. */
export const COUNTRIES = [
  nested([], 1000),
  nested(['Italy'], 500),
  nested(['Italy', 'Naples'], 300),
  nested(['Italy', 'Verona'], 150),
  nested(['Italy', '$others'], 50, true),
  nested(['France'], 300),
  nested(['France', ''], 300),
  nested(['Norway'], 150),
  nested(['Norway', 'Bergen'], 150),
  nested(['$others'], 50, true),
]

/** What was given back is more than what came in: all of it, or in one country alone. */
export const REFUNDS = [
  nested([], 100),
  nested(['Italy'], 130),
  nested(['Italy', 'Naples'], 160),
  nested(['Italy', 'Verona'], -30),
  nested(['France'], -30),
  nested(['France', ''], -30),
]
