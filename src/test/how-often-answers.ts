import type { Message, MessageInitShape } from '@bufbuild/protobuf'
import type { HowOftenResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

export type HowOftenAnswer = Exclude<MessageInitShape<typeof HowOftenResultSchema>, Message>

/** How many times each of 2,079 people did an event. */
export const TIMES: HowOftenAnswer = {
  personCount: 2079n,
  mean: 2.7638,
  median: 2,
  oncePercentage: 37.999,
  ranges: [
    { from: 1, to: 1, personCount: 790n },
    { from: 2, to: 2, personCount: 520n },
    { from: 3, to: 3, personCount: 249n },
    { from: 4, to: 5, personCount: 270n },
    { from: 6, to: 10, personCount: 145n },
    { from: 11, to: 20, personCount: 63n },
    { from: 21, to: 50, personCount: 42n },
  ],
}

/** What a property adds up to for each of 1,204 people. Two gave back more than they paid. */
export const SUMS: HowOftenAnswer = {
  personCount: 1204n,
  mean: 48.25,
  median: 31.5,
  ranges: [
    { to: 0, personCount: 2n },
    { from: 0, to: 20, personCount: 402n },
    { from: 20, to: 40, personCount: 331n },
    { from: 40, to: 60, personCount: 188n },
    { from: 60, to: 80, personCount: 121n },
    { from: 80, to: 100, personCount: 74n },
    { from: 100, to: 120, personCount: 0n },
    { from: 120, to: 140, personCount: 41n },
    { from: 140, personCount: 45n },
  ],
}
