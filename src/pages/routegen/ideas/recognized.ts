import { clone } from '@bufbuild/protobuf'
import { useMemo, useState } from 'react'
import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { InsightType, QueryRequestSchema, type QueryResponse } from '@/api/genproto/shared/insights/v1/insights_pb'
import { defaultRange } from '@/lib/date-presets'
import { autoGranularity } from '@/lib/granularity'
import { buildTrafficStatQuery, resolveNavEvent } from '../overview/traffic-queries'
import { useTrafficQuery } from '../overview/use-traffic-query'
import { ENOUGH_KNOWN, isMostlyCookieless } from './verdicts'

const totalOf = (result: QueryResponse['result']) => (result.case === 'segmentation' ? result.value.total : 0)

// Whoever opened a page, and those of them whom pug would know again.
const visitorQueries = (page: string) => {
  const everybody = buildTrafficStatQuery(page, 'users', InsightType.SEGMENTATION)
  const known = clone(QueryRequestSchema, everybody)
  if (known.spec) known.spec.includeCookieless = false
  return { everybody, known }
}

/**
 * Whether it is an app, which knows its people by their device, also beside a website without cookies. Null until the
 * events are known.
 */
export const sendsScreens = (events: EventNameMeta[] | null) => events && !!resolveNavEvent(events, ['screen_view'])

/**
 * Whether pug would know enough of a project's visitors again to tell who comes back, by those of the last 30 days. Null
 * until that is known, and true where nobody asks or can say.
 */
export const useRecognized = (events: EventNameMeta[] | null, asks: boolean) => {
  const [range] = useState(defaultRange)
  const granularity = autoGranularity(range)
  const page = events && !sendsScreens(events) ? resolveNavEvent(events, ['page_view'])?.name : undefined
  const queries = useMemo(() => visitorQueries(page ?? ''), [page])

  const known = useTrafficQuery(queries.known, range, granularity, 'ideas-known', { enabled: asks && !!page })
  const knownCount = totalOf(known.result)
  const areFew = known.fresh && knownCount < ENOUGH_KNOWN
  const all = useTrafficQuery(queries.everybody, range, granularity, 'ideas-everybody', { enabled: areFew })

  if (!asks) return true
  if (!events) return null
  if (!page || known.error || all.error) return true
  if (!known.fresh || (areFew && !all.fresh)) return null
  return !areFew || !isMostlyCookieless(knownCount, totalOf(all.result))
}
