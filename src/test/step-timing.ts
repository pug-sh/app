import { create } from '@bufbuild/protobuf'
import { durationFromMs } from '@bufbuild/protobuf/wkt'
import { StepTimingSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

const seconds = (value: number) => durationFromMs(value * 1000)

const middle = (times: number[]) => {
  const at = times.length / 2
  return (times[Math.ceil(at) - 1] + times[Math.floor(at)]) / 2
}

/**
 * What the server sends of how long people took to a step: `times` in seconds, the shortest first. With more people than
 * times they are a sample, and `median` is everybody's.
 */
export const timed = (times: number[], people = times.length, median = middle(times)) =>
  create(StepTimingSchema, {
    median: seconds(median),
    p95: seconds(times[Math.ceil(times.length * 0.95) - 1]),
    distribution: [{ count: BigInt(people) }, {}],
    sampleSeconds: times,
  })

/** The same from a server that sends no sample yet. */
export const timedBefore = (times: number[]) => create(StepTimingSchema, { ...timed(times), sampleSeconds: [] })
