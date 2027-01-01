import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { InsightQuerySpecSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { OLD_TRIAL, OLD_TRIAL_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { eventNamer, findSaved, hasSavedEvent, isSavedKind, kindsOf, liveOnes, savedKind, usedIn } from './saved-events'

const saved = [SIGNED_UP, OLD_TRIAL]
const ELSEWHERE = '@d5l0a1b2c3d4e5f6g7ha'

describe('a saved event in a chart', () => {
  it('is named by its id, as no event can be', () => {
    expect(savedKind(SIGNED_UP)).toBe(SIGNED_UP_KIND)
    expect([SIGNED_UP_KIND, 'page_view', '', undefined].map(isSavedKind)).toEqual([true, false, false, false])
    expect(findSaved(SIGNED_UP_KIND, saved)).toBe(SIGNED_UP)
    expect(findSaved('page_view', saved)).toBeUndefined()
    expect(findSaved(SIGNED_UP_KIND, null)).toBeUndefined()
  })

  it('is one of its rows', () => {
    const chart = (...kinds: string[]) =>
      create(InsightQuerySpecSchema, { events: kinds.map(kind => ({ event: { kind } })) })
    const charts = [chart('page_view', SIGNED_UP_KIND), chart('page_view', ''), undefined]
    expect(charts.map(hasSavedEvent)).toEqual([true, false, false])
  })

  it('stands for the events that it counts, each once', () => {
    expect(kindsOf(SIGNED_UP_KIND, saved)).toEqual(['page_view', 'account_created'])
    const pages = create(SavedEventSchema, { id: 'p', events: [{ kind: 'page_view' }, { kind: 'page_view' }] })
    expect(kindsOf('@p', [pages])).toEqual(['page_view'])
    expect(kindsOf('purchase', saved)).toEqual(['purchase'])
    expect(kindsOf('purchase', null)).toEqual(['purchase'])
  })

  it('stands for none where it was deleted or is of another project, and for nothing known before the list is in', () => {
    expect(kindsOf(OLD_TRIAL_KIND, saved)).toEqual([])
    expect(kindsOf(ELSEWHERE, saved)).toEqual([])
    expect(kindsOf(SIGNED_UP_KIND, null)).toBeNull()
  })

  it('can be picked until it was deleted', () => {
    expect(liveOnes(saved)).toEqual([SIGNED_UP])
    expect(liveOnes(null)).toEqual([])
  })
})

it.each([
  [{}, ''],
  [{ tileCount: 1 }, '1 tile'],
  [{ linkCount: 2 }, '2 links'],
  [{ tileCount: 3, linkCount: 1 }, '3 tiles and 1 link'],
])('says where a saved event is used: %o', (counts, said) => {
  expect(usedIn(create(SavedEventSchema, counts))).toBe(said)
})

describe('the name of an event in a chart', () => {
  it('is that of the list, then that of the answer', () => {
    const answered = { [SIGNED_UP_KIND]: 'Registered', [ELSEWHERE]: 'Asked for a demo' }
    expect(eventNamer(saved, answered)(SIGNED_UP_KIND)).toBe('Signed up')
    expect(eventNamer(null, answered)(SIGNED_UP_KIND)).toBe('Registered')
    expect(eventNamer(saved, answered)(ELSEWHERE)).toBe('Asked for a demo')
  })

  it('stays there after it was deleted', () => {
    expect(eventNamer(saved)(OLD_TRIAL_KIND)).toBe('Trial started')
  })

  it('is never the id', () => {
    expect(eventNamer(saved)(ELSEWHERE)).toBe('Saved event')
    expect(eventNamer(null)(SIGNED_UP_KIND)).toBe('Saved event')
  })

  it('is its own for any other event', () => {
    expect(eventNamer(saved)('page_view')).toBe('page_view')
    expect(eventNamer(saved)('')).toBe('')
  })
})
