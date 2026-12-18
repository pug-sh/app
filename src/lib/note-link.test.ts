import { afterEach, describe, expect, it } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { dropNoteParam, noteLinkHref, readNoteParam } from './note-link'

const ID = 'a'.repeat(20)
const DRAWN = { from: new Date(1000), to: new Date(2000), granularity: Granularity.DAY }
const params = (href: string) => Object.fromEntries(new URL(href).searchParams)

describe('noteLinkHref', () => {
  // A page given only the window may draw other buckets, and read the notes from a later start than the chart did.
  it('adds the note, the window and the buckets its chart drew to a URL without a window', () => {
    const href = noteLinkHref('https://app.test/p/x/dashboards/d1', ID, DRAWN)
    expect(params(href)).toEqual({ tf: '1000', tt: '2000', gr: String(Granularity.DAY), note: ID })
  })

  it('puts the buckets its chart drew in place of the ones the URL names', () => {
    const href = noteLinkHref(`https://app.test/p/x/overview?gr=${Granularity.HOUR}`, ID, DRAWN)
    expect(params(href)).toEqual({ gr: String(Granularity.DAY), tf: '1000', tt: '2000', note: ID })
  })

  it("leaves the URL's buckets for a chart that names none", () => {
    const href = noteLinkHref(`https://app.test/p/x/overview?gr=${Granularity.HOUR}`, ID, {
      ...DRAWN,
      granularity: undefined,
    })
    expect(params(href)).toEqual({ gr: String(Granularity.HOUR), tf: '1000', tt: '2000', note: ID })
  })

  it('keeps a window the URL has, with its buckets', () => {
    const href = noteLinkHref(`https://app.test/p/x/insights?tf=5&tt=9&gr=${Granularity.HOUR}`, ID, DRAWN)
    expect(href).toBe(`https://app.test/p/x/insights?tf=5&tt=9&gr=${Granularity.HOUR}&note=${ID}`)
  })

  it('takes the place of another note', () => {
    const href = noteLinkHref(`https://app.test/?tf=5&tt=9&note=${'b'.repeat(20)}`, ID, DRAWN)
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
