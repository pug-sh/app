import { describe, expect, it } from 'vitest'
import { Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { isPugOrigin } from './note-origin'

describe('isPugOrigin', () => {
  it.each([
    ["a person's", Origin.PERSON, false],
    ['no origin', Origin.UNSPECIFIED, false],
    ['a burst', Origin.BURST, true],
    ['a traffic source', Origin.TRAFFIC_SOURCE, true],
    ['a gap in traffic', Origin.TRAFFIC_GAP, true],
    // The server learns of a new kind of note before an open tab does, and only pug writes new kinds.
    ['an origin newer than this build', 99 as Origin, true],
  ])('reads %s as %s', (_name, origin, pugs) => expect(isPugOrigin(origin)).toBe(pugs))
})
