import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { dropNote, surgeNote } from '@/test/pug-notes'
import { nextLine, setbacksOf, tellSetback } from './setbacks'

const written = (text: string, category: Category, start = '2026-10-28T14:00:00Z') =>
  create(AnnotationSchema, {
    id: text,
    text,
    category,
    origin: Origin.PERSON,
    startTime: timestampFromDate(new Date(start)),
  })

describe('what went wrong', () => {
  it('has the drops pug saw and the incidents people wrote down, the newest first', () => {
    const notes = [
      written('Checkout failed', Category.INCIDENT, '2026-10-28T14:00:00Z'),
      surgeNote('one.example', 300, { did: 12 }),
      dropNote(3, 0, 80, '2026-12-01T00:00:00Z'),
      written('New prices', Category.RELEASE, '2026-12-02T00:00:00Z'),
      written('Search failed', Category.INCIDENT, '2026-12-03T00:00:00Z'),
    ]
    expect(setbacksOf(notes).map(({ id }) => id)).toEqual(['Search failed', 'id-drop', 'Checkout failed'])
  })

  it.each([
    [3, 0, 80, '3 visitors in the first 24 hours and none in the next, usually about 80 a day'],
    [1, 2, 1200, '1 visitor in the first 24 hours and 2 in the next, usually about 1,200 a day'],
    [0, 0, 45, 'No visitors in the first 24 hours and none in the next, usually about 45 a day'],
  ])('says how far visitors fell: %s, then %s, of a usual %s', (first, second, usual, line) => {
    expect(tellSetback(dropNote(first, second, usual))).toEqual({ title: 'Visitors fell far below usual', line })
  })

  it('says what a person wrote under the incident', () => {
    const note = written('Checkout failed\n\nThe **provider** was down.\nBack at 16:40.', Category.INCIDENT)
    expect(tellSetback(note)).toEqual({ line: 'The provider was down.' })
  })
})

describe("the line under a note's title", () => {
  it.each([
    ['a note of one line', 'Launch', ''],
    ['a list, whose first item is the title', '- Prices\n- Plans', 'Plans'],
    ['a block of code, whose first line is the title', '```\nfoo\nbar\n```', 'bar'],
  ])('of %s', (_name, text, line) => {
    expect(nextLine(written(text, Category.RELEASE))).toBe(line)
  })

  it('is empty for what pug wrote, whose title says it all', () => {
    expect(nextLine(dropNote(3, 0, 80))).toBe('')
  })
})
