import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { type Annotation, AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { bucketNotes } from './annotation-buckets'

// Daily buckets in Asia/Kolkata, whose days start at 18:30 UTC.
const STARTS = [new Date('2026-05-11T18:30:00Z'), new Date('2026-05-12T18:30:00Z'), new Date('2026-05-13T18:30:00Z')]
const WINDOW_END = new Date('2026-05-14T18:30:00Z')

const note = (id: string, start: string, end?: string) =>
  create(AnnotationSchema, {
    id,
    text: id,
    origin: end ? Origin.BURST : Origin.PERSON,
    startTime: timestampFromDate(new Date(start)),
    endTime: end ? timestampFromDate(new Date(end)) : undefined,
  })

// The bucket bucketNotes puts n in, or undefined when it puts n nowhere.
const bucketOf = (n: Annotation) => {
  for (const [start, notes] of bucketNotes(STARTS, WINDOW_END, [n])) {
    if (notes.includes(n)) return STARTS.findIndex(s => s.getTime() === start)
  }
  return undefined
}

describe('bucketNotes', () => {
  it.each([
    ['inside the second bucket', '2026-05-12T19:00:00Z', 1],
    ['a minute before the second bucket', '2026-05-12T18:29:00Z', 0],
    ['before the first bucket', '2026-05-11T18:00:00Z', undefined],
    ['at the end of the window', '2026-05-14T18:30:00Z', undefined],
  ])('puts a note %s in bucket %s', (_, start, want) => {
    expect(bucketOf(note('n', start))).toBe(want)
  })

  it('puts a burst note in the bucket its start is in', () => {
    expect(bucketOf(note('b', '2026-05-12T19:00:00Z', '2026-05-12T19:30:00Z'))).toBe(1)
  })

  it('keeps the notes of a bucket in start-time order', () => {
    const later = note('later', '2026-05-12T21:00:00Z')
    const earlier = note('earlier', '2026-05-12T20:00:00Z')
    expect(
      bucketNotes(STARTS, WINDOW_END, [later, earlier])
        .get(STARTS[1].getTime())
        ?.map(n => n.id),
    ).toEqual(['earlier', 'later'])
  })
})
