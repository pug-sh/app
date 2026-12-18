import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { formatNoteWhen, noteAuthor, noteTitle, splitNote } from './note-text'

describe('noteTitle', () => {
  it.each([
    ['**Launch** v2\nmore', 'Launch v2'],
    ['  \n# Heading\nbody', 'Heading'],
    ['[docs](https://x.dev) moved', 'docs moved'],
    ['**[Show HN](https://example.com/a)** is _up_', 'Show HN is up'],
    ['Live: https://www.example.com/a.', 'Live: example.com/a.'],
    ['- first\n- second', 'first'],
    ['2. second', 'second'],
    ['> quoted', 'quoted'],
    ['```\nv2.1\n```', 'v2.1'],
  ])('titles %j as %j', (text, title) => expect(noteTitle(text)).toBe(title))

  // Most notes are plain text, which a title must not read marks into any more than the note itself does.
  it.each([
    '[EU] Search paused',
    '#1 on Product Hunt',
    '-5% signups',
    '3.5 is out',
    '>50% from ads',
    '*****',
    '2 * 3 * 4',
    'user_id_ is gone',
    // A fence that never closes, which the drawer shows as text too.
    '```example',
  ])('leaves %j as typed', text => expect(noteTitle(text)).toBe(text))
})

describe('splitNote', () => {
  it.each([
    ['**Launch** v2', '**Launch** v2', ''],
    ['Launch\n\non *every* plan', 'Launch', '\non *every* plan'],
    ['  \n# Launch\n- a\n- b', 'Launch', '- a\n- b'],
    ['- Launch', 'Launch', ''],
    ['```example', '```example', ''],
    ['```js\nconst x', '```js', 'const x'],
  ])('splits %j into %j and %j', (text, title, body) => expect(splitNote(text)).toEqual({ title, body }))

  it.each(['- a\n- b', '  1. a\n  2. b', '> a\n> b', '```\na\n```'])('keeps %j whole under its title', text =>
    expect(splitNote(text)).toEqual({ title: 'a', body: text }),
  )
})

describe('noteAuthor', () => {
  it('names pug for a burst', () => expect(noteAuthor(create(AnnotationSchema, { origin: Origin.BURST }))).toBe('pug'))

  it.each([
    ['Ada', 'Ada'],
    ['', 'Former member'],
  ])('names a person %j as %j', (authorDisplayName, name) =>
    expect(noteAuthor(create(AnnotationSchema, { origin: Origin.PERSON, authorDisplayName }))).toBe(name),
  )
})

describe('formatNoteWhen', () => {
  const NOW = new Date('2026-06-01T00:00:00Z')
  const when = (start: string, timeZone: string) =>
    formatNoteWhen(create(AnnotationSchema, { startTime: timestampFromDate(new Date(start)) }), timeZone, NOW)

  // A zone's short name is the locale's, which the machine running this has: en-IN has IST where en-US has GMT+5:30,
  // and fr-FR has TU for UTC. The day and the clock are always en-US's.
  const zone = (at: string, timeZone: string) =>
    new Intl.DateTimeFormat(undefined, { timeZone, timeZoneName: 'short' })
      .formatToParts(new Date(at))
      .find(({ type }) => type === 'timeZoneName')?.value

  it.each([
    ['2026-05-01T09:00:00Z', 'May 1, 09:00'],
    ['2025-05-01T00:00:00Z', 'May 1, 2025, 00:00'],
  ])("tells %s as %j and UTC's name", (start, text) =>
    expect(when(start, 'UTC')).toBe(`${text} ${zone(start, 'UTC')}`),
  )

  it.each([
    ['2026-05-01T18:45:00Z', 'Asia/Kolkata', 'May 2, 00:15'],
    ['2026-01-15T09:00:00Z', 'America/New_York', 'Jan 15, 04:00'],
    ['2026-07-15T09:00:00Z', 'America/New_York', 'Jul 15, 05:00'],
  ])("tells %s in %s's time, by its name that day", (start, timeZone, text) =>
    expect(when(start, timeZone)).toBe(`${text} ${zone(start, timeZone)}`),
  )

  it("tells UTC for a zone the browser doesn't know", () =>
    expect(when('2026-05-01T09:00:00Z', 'Mars/Phobos')).toBe('May 1, 09:00 UTC'))
})
