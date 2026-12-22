import { create } from '@bufbuild/protobuf'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { limitViolation } from '@/lib/query-limits'
import { validator } from '@/network/validator'
import { type ActiveFilter, createFilter } from './filter-model'
import { toProtoFilters } from './filter-proto'

const protoFilter = (filter: ActiveFilter) => create(PropertyFilterSchema, toProtoFilters([filter])[0])

// The same rules the server enforces on every request.
const validate = (filter: ActiveFilter) => validator.validate(PropertyFilterSchema, protoFilter(filter))

const LIMIT_RULES = ['repeated.max_items', 'string.max_len']

// The server refuses a whole request over one invalid filter, so a bad dashboard filter would fail every tile. One
// that is only over a limit is left to the tiles, which say so: without it, they would draw more than was asked for.
export const filterViolation = (filter: ActiveFilter) => {
  const result = validate(filter)
  if (result.kind === 'invalid') return result.violations.find(({ ruleId }) => !LIMIT_RULES.includes(ruleId))?.message
  return result.error?.message
}

const NOT_NUMBER = 'Enter a valid number'
const NOT_NUMBERS = 'Enter valid numbers'

// Plain wording for the rules a value can break; the rule messages name proto fields (`values[0]`).
const hintFor = (filter: ActiveFilter, notNumber: string) => {
  const result = validate(filter)
  if (result.kind === 'invalid') {
    const violation = result.violations[0]
    if (violation.ruleId === 'property_filter.numeric_value_required') return notNumber
    if (violation.ruleId === 'property_filter.between_ordered_values') return "Min can't be above max"
    return limitViolation(PropertyFilterSchema, protoFilter(filter)) ?? violation.message
  }
  // `between_ordered_values` compares with double(), which throws on a non-numeric string instead of
  // failing, so a bound that is not a number can surface as an evaluation error rather than a violation.
  if (result.kind === 'error') return notNumber
  return undefined
}

// Why the server would refuse this range, or undefined if it would take it. Silent until both
// bounds are typed, so the hint does not nag on a half-filled pair. Trims as the commit handlers do, so
// what passes here is exactly what gets sent.
export const rangeHint = (operator: FilterOperator, min: string, max: string) => {
  const low = min.trim()
  const high = max.trim()
  if (!low || !high) return undefined
  return hintFor(createFilter('range', PropertySource.CUSTOM, operator, [low, high]), NOT_NUMBERS)
}

// The same for a single value. Which operators need a number is the validator's call, not a list kept
// here: gt/gte/lt/lte come back with a hint for text, equals/contains never do.
export const numberHint = (operator: FilterOperator, value: string) => {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return hintFor(createFilter('value', PropertySource.CUSTOM, operator, trimmed), NOT_NUMBER)
}

// Which bound to mark when `rangeHint` has something to say: the one that is not a number, or both when
// each is fine alone and only the pair is wrong. A bound is checked against itself, which can only fail
// the numeric rule.
export const rangeInvalidBounds = (operator: FilterOperator, min: string, max: string) => {
  if (rangeHint(operator, min, max) === undefined) return { min: false, max: false }
  const minBad = rangeHint(operator, min, min) !== undefined
  const maxBad = rangeHint(operator, max, max) !== undefined
  if (!minBad && !maxBad) return { min: true, max: true }
  return { min: minBad, max: maxBad }
}

// Why the server would refuse a list of values, too many or one too long, or undefined if it would take them.
// Checked on the whole list a filter would hold, before a value is added to it.
export const listHint = (values: readonly string[]) =>
  limitViolation(
    PropertyFilterSchema,
    protoFilter(createFilter('list', PropertySource.CUSTOM, FilterOperator.IN, [...values])),
  )
