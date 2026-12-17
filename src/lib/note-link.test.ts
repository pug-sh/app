import { afterEach, describe, expect, it } from 'vitest'
import { dropNoteParam, noteLinkHref, readNoteParam } from './note-link'

const ID = 'a'.repeat(20)

describe('noteLinkHref', () => {
  it('adds the note and the window to a URL without one', () => {
    const href = noteLinkHref('https://app.test/p/x/overview?gr=2', ID, { from: new Date(1000), to: new Date(2000) })
    expect(Object.fromEntries(new URL(href).searchParams)).toEqual({ gr: '2', tf: '1000', tt: '2000', note: ID })
  })

  it('keeps a window the URL has', () => {
    const href = noteLinkHref('https://app.test/p/x/insights?tf=5&tt=9', ID, { from: new Date(1), to: new Date(2) })
    expect(href).toBe(`https://app.test/p/x/insights?tf=5&tt=9&note=${ID}`)
  })

  it('takes the place of another note', () => {
    const href = noteLinkHref(`https://app.test/?tf=5&tt=9&note=${'b'.repeat(20)}`, ID, {
      from: new Date(1),
      to: new Date(2),
    })
    expect(new URL(href).searchParams.getAll('note')).toEqual([ID])
  })
})

describe('readNoteParam', () => {
  it('reads an id', () => {
    expect(readNoteParam(`?gr=2&note=${ID}`)).toBe(ID)
  })

  it.each(['<script>', 'abc', '', 'z'.repeat(20), 'a'.repeat(21)])('ignores %j', value => {
    expect(readNoteParam(`?note=${value}`)).toBeUndefined()
  })
})

describe('dropNoteParam', () => {
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('leaves the rest of the URL as it is', () => {
    window.history.replaceState({ key: 1 }, '', `/p/x/overview?gr=2&note=${ID}#top`)
    dropNoteParam()
    expect(window.location.href).toMatch(/\/p\/x\/overview\?gr=2#top$/)
    expect(window.history.state).toEqual({ key: 1 })
  })
})
