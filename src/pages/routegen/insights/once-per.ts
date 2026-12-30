import type { GetFilterSchemaResponse, PropertyKeyMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { isQueryable } from '@/lib/query-limits'

// By its name alone. The capitals tell orderId from paid and grid.
export const looksLikeId = (name: string) =>
  /(^|[_.-])(id|uuid|guid)$/i.test(name) || /[a-z0-9](Id|ID|Uuid|UUID|Guid|GUID)$/.test(name)

// The server lists Pug's own for every event, with a count of 0 where no event of that kind has them.
const sentNames = (keys: PropertyKeyMeta[]) =>
  keys.filter(({ name, count }) => count > 0n && isQueryable(name)).map(({ name }) => name)

const inEach = ([first = [], ...rest]: string[][]) => {
  const others = rest.map(names => new Set(names))
  return first.filter(name => others.every(names => names.has(name)))
}

/** What the events of every step were sent with, the project's own named like an ID first. */
export const sharedProperties = (steps: GetFilterSchemaResponse[]) => {
  const own = inEach(steps.map(({ customPropertyKeys }) => sentNames(customPropertyKeys)))
  const ids = own.filter(looksLikeId)
  return {
    own: [...ids, ...own.filter(name => !looksLikeId(name))],
    system: inEach(steps.map(({ autoPropertyKeys }) => sentNames(autoPropertyKeys))),
    hasId: ids.length > 0,
  }
}
