import { describe, expect, it } from 'vitest'
import { noteTitle } from './note-text'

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
  ])('leaves %j as typed', text => expect(noteTitle(text)).toBe(text))
})
