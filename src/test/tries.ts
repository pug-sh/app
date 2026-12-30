import { create } from '@bufbuild/protobuf'
import { FunnelResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

/**
 * What the server sends of a funnel that counts once per `property`: how many tries got to each step, and for each
 * step its events and those of them without the property. Without tries there is no series.
 */
export const byTry = (
  tries: Record<string, number>,
  events: (readonly [all: number, without: number])[],
  property = 'attempt_id',
) => {
  const steps = Object.entries(tries).map(([eventKind, total]) => ({ eventKind, total }))
  return create(FunnelResultSchema, {
    series: steps.length > 0 ? [{ steps }] : [],
    sameProperties: [property],
    stepEvents: events.map(([all, without]) => ({ eventCount: BigInt(all), skippedEventCount: BigInt(without) })),
  })
}
