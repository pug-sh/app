import { fromJson } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { isPugOrigin } from './note-origin'

describe('isPugOrigin', () => {
  it.each([
    ["a person's", Origin.PERSON, false],
    ['a burst', Origin.BURST, true],
    ['a traffic source', Origin.TRAFFIC_SOURCE, true],
    ['a gap in traffic', Origin.TRAFFIC_GAP, true],
  ])('reads %s as %s', (_name, origin, pugs) => expect(isPugOrigin(origin)).toBe(pugs))

  // The server learns of a new kind of note before an open tab does, and only pug writes new kinds. The transport reads
  // JSON, ignoring what it doesn't know, so an origin's name this build lacks comes out as no origin.
  it("reads an origin newer than this build as pug's", () => {
    const note = fromJson(AnnotationSchema, { origin: 'ORIGIN_NEWER_THAN_THIS_BUILD' }, { ignoreUnknownFields: true })
    expect(isPugOrigin(note.origin)).toBe(true)
  })
})
