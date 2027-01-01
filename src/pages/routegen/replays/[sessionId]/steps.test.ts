// @vitest-environment node
import { create } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { GoalSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { chaptersOf, goalsOf, happenedIn, marksOf, pagesOf } from './steps'

const start = Date.UTC(2026, 8, 1, 10)
const event = (kind: string, at: number, customProperties = {}) =>
  create(ActivityEventSchema, {
    eventId: `${kind} ${at}`,
    kind,
    occurTime: timestampFromMs(start + at),
    customProperties,
  })

const reached = (displayName: string, ...ids: string[]) => ({
  goal: create(GoalSchema, { id: displayName, displayName }),
  ids: new Set(ids),
})

const marks = (total: number, ...events: ReturnType<typeof event>[]) =>
  marksOf(happenedIn(events, start, start + total).steps, total, []).map(({ at, steps }) => [
    at,
    ...steps.map(step => step.event.kind),
  ])

describe('marksOf', () => {
  it('marks where each thing happened, and leaves out the scrolling', () => {
    const events = [event('page_view', 0), event('scroll', 2000), event('click', 4000), event('signup', 9000)]
    expect(marks(10_000, ...events)).toEqual([
      [0, 'page_view'],
      [4000, 'click'],
      [9000, 'signup'],
    ])
  })

  it('puts what is too close to tell apart in one mark, the most telling first', () => {
    const events = [event('click', 5000), event('page_view', 5050), event('signup', 5100), event('click', 5200)]
    expect(marks(10_000, ...events)).toEqual([
      [5000, 'signup', 'page_view', 'click'],
      [5200, 'click'],
    ])
  })

  it('makes one of the clicks on one spot', () => {
    const at = { x: 10, y: 10, text: 'Buy' }
    const events = [event('click', 3000, at), event('click', 3300, at), event('dead_click', 3800, at)]
    expect(marks(10_000, ...events)).toEqual([[3000, 'dead_click']])
    expect(happenedIn(events, start, start + 10_000).steps[0].count).toBe(2)
  })

  // The recorder has yet to load then.
  it('puts what happened as the page opened at the start', () => {
    const events = [event('click', -900), event('page_view', -800), event('purchase', -790), event('click', 5000)]
    expect(marks(10_000, ...events)).toEqual([
      [0, 'purchase', 'page_view'],
      [5000, 'click'],
    ])
  })

  it('puts what made a recording start at its start, and not what came long before', () => {
    const events = [event('page_view', -60_000), event('add_to_cart', -30_000), event('rage_click', -500)]
    expect(marks(10_000, ...events)).toEqual([[0, 'rage_click']])
  })

  it('ends with what led to the next page, and leaves that page to its own recording', () => {
    const events = [event('form_submit', 10_002), event('page_view', 10_400), event('purchase', 10_410)]
    expect(marks(10_000, ...events)).toEqual([[10_000, 'form_submit']])
    expect(marks(10_000, event('click', 11_500))).toEqual([])
  })

  it('never has more marks than have room', () => {
    const events = Array.from({ length: 1000 }, (_, i) => event('beat', i * 10))
    expect(marks(10_000, ...events).length).toBeLessThanOrEqual(60)
    expect(marks(0, event('a', 0), event('b', 0))).toEqual([[0, 'a', 'b']])
  })

  it('puts what reached a goal before all else in its mark', () => {
    const events = [event('signup', 5000), event('click', 5010)]
    const { steps } = happenedIn(events, start, start + 10_000)
    const [mark] = marksOf(steps, 10_000, [reached('Book a call', 'click 5010')])
    expect(mark.steps.map(step => step.event.kind)).toEqual(['click', 'signup'])
  })
})

describe('the rows of the list', () => {
  const rows = (total: number, ...events: ReturnType<typeof event>[]) =>
    happenedIn(events, start, start + total).rows.map(({ at, event, count }) => [at, event.kind, count])

  it('say how often a button was pressed in a burst, and apart from that what the burst was', () => {
    const at = { x: 10, y: 10 }
    const clicks = [3000, 3100, 3200].map(ms => event('click', ms, { ...at, text: 'Buy' }))
    const reports = [event('rage_click', 3210, at), event('dead_click', 3500, at), event('dead_click', 3600, at)]
    const events = [...clicks, ...reports, event('purchase', 6000)]
    expect(rows(10_000, ...events)).toEqual([
      [3000, 'click', 3],
      [3210, 'rage_click', 1],
      [3500, 'dead_click', 2],
      [6000, 'purchase', 1],
    ])
  })

  it('show the event that their mark on the seek bar does, such as the deepest of the scrolls', () => {
    const scrolls = [event('scroll', 4000, { percent: 80 }), event('scroll', 6000, { percent: 97 })]
    const goals = [reached('Read it', 'scroll 4000')]
    const { steps, rows } = happenedIn(
      [...scrolls, event('scroll', 8000, { percent: 60 })],
      start,
      start + 10_000,
      goals,
    )
    expect(rows).toMatchObject([{ at: 4000, count: 3, event: { eventId: 'scroll 6000' } }])
    expect(rows[0].event).toBe(steps[0].event)
  })

  it('never lie outside the replay', () => {
    const at = { x: 10, y: 10, text: 'Buy' }
    expect(rows(10_000, event('click', -500, at), event('dead_click', 200, at), event('signup', 10_800))).toEqual([
      [0, 'click', 1],
      [200, 'dead_click', 1],
      [10_000, 'signup', 1],
    ])
  })
})

describe('a goal', () => {
  const rows = (events: ReturnType<typeof event>[], ...goals: ReturnType<typeof reached>[]) =>
    happenedIn(events, start, start + 10_000, goals).rows.map(row => [
      row.at,
      row.event.kind,
      row.count,
      ...goalsOf([row], goals).map(goal => goal.displayName),
    ])

  it('stands where it was reached, and not where the clicks or the scrolling before it began', () => {
    const at = { x: 10, y: 10, text: 'Next' }
    const scrolls = [4000, 6000, 8000, 9000].map(ms => event('scroll', ms))
    const events = [event('click', 1000, at), event('click', 3000, at), ...scrolls]
    const half = reached('Half', 'scroll 6000', 'scroll 8000', 'scroll 9000')
    const whole = reached('Whole', 'scroll 8000', 'scroll 9000')
    expect(rows(events, reached('Second slide', 'click 3000'), half, whole)).toEqual([
      [1000, 'click', 1],
      [3000, 'click', 1, 'Second slide'],
      [6000, 'scroll', 1, 'Half'],
      [8000, 'scroll', 2, 'Half', 'Whole'],
    ])
  })

  it('leaves a burst of clicks whole when the first of them reached it', () => {
    const at = { x: 10, y: 10, text: 'Buy' }
    const clicks = [3000, 3100, 3200, 3400].map(ms => event('click', ms, at))
    const events = [...clicks.slice(0, 3), event('rage_click', 3300, at), clicks[3]]
    expect(rows(events, reached('Buy', ...clicks.map(click => click.eventId)))).toEqual([
      [3000, 'click', 4, 'Buy'],
      [3300, 'rage_click', 1],
    ])
  })
})

const site = 'https://shop.example'
const view = (path: string, at: number) =>
  create(ActivityEventSchema, { ...event('page_view', at), autoProperties: { $url: `${site}${path}` } })
const load = (path: string, from: number, to: number, streamId = path) => ({
  streamId,
  url: `${site}${path}`,
  from,
  to,
})

describe('pagesOf', () => {
  const pages = (
    shown: ReturnType<typeof load>[],
    views: ReturnType<typeof view>[] = [],
    loads: ReturnType<typeof load>[] = shown,
  ) => pagesOf(happenedIn(views, start, start + 60_000).steps, loads, shown).map(({ from, path }) => [from, path])

  // A view is tracked before its recording begins.
  it('has each page load from where it can be seen, and each page opened without one from its view', () => {
    const views = [view('/', -900), view('/blue', 4000), view('/cart', 10_300), view('/cart?step=2', 15_000)]
    expect(pages([load('/', 0, 10_000), load('/cart', 11_000, 20_000)], views)).toEqual([
      [0, '/'],
      [4000, '/blue'],
      [11_000, '/cart'],
      [15_000, '/cart?step=2'],
    ])
  })

  it('needs no views', () => {
    expect(pages([load('/', 0, 10_000), load('/cart', 11_000, 20_000)])).toEqual([
      [0, '/'],
      [11_000, '/cart'],
    ])
  })

  it('has one page where it was only loaded again', () => {
    const views = [view('/', 0), view('/', 10_300)]
    expect(pages([load('/', 0, 10_000, 'a'), load('/', 11_000, 20_000, 'b')], views)).toEqual([[0, '/']])
  })

  it('leaves out a tab that opened behind, and the page that nothing was recorded of', () => {
    const [home, behind, cart] = [load('/', 0, 10_000), load('/blue', 5000, 20_000), load('/cart', 11_000, 20_000)]
    const views = [view('/', 0), view('/blue', 4200), view('/cart', 10_300), view('/left', 20_400)]
    expect(pages([home, cart], views, [home, behind, cart])).toEqual([
      [0, '/'],
      [11_000, '/cart'],
    ])
  })

  it('comes back to a tab on the page that it was left on', () => {
    const [app, help] = [load('/', 0, 30_000), load('/help', 10_000, 20_000)]
    const views = [view('/', 0), view('/reports', 6000), view('/help', 9500), view('/settings', 25_000)]
    const back = { ...app, from: 20_000 }
    expect(pages([{ ...app, to: 10_000 }, help, back], views, [app, help])).toEqual([
      [0, '/'],
      [6000, '/reports'],
      [10_000, '/help'],
      [20_000, '/reports'],
      [25_000, '/settings'],
    ])
  })

  it('goes by the tab that opened last until it is known which one was in sight', () => {
    const loads = [load('/', 0, 30_000), load('/help', 10_000, 20_000)]
    expect(pages(loads, [view('/late', 15_000)])).toEqual([
      [0, '/'],
      [10_000, '/help'],
      [15_000, '/late'],
    ])
  })
})

describe('chaptersOf', () => {
  const chapters = (total: number, ...events: ReturnType<typeof event>[]) => {
    const pages = pagesOf(happenedIn(events, start, start + total).steps, [], [load('/', 0, total)])
    return chaptersOf(pages, total).map(({ from, to, path }) => [from, to, path])
  }

  it('lasts from the view of a page to that of the next', () => {
    const events = [view('/', 0), event('click', 3000), view('/cart', 4000), view('/checkout', 9000)]
    expect(chapters(10_000, ...events)).toEqual([
      [0, 4000, '/'],
      [4000, 9000, '/cart'],
      [9000, 10_000, '/checkout'],
    ])
  })

  it('is one for the whole replay where no page is known', () => {
    expect(chaptersOf([], 10_000)).toEqual([{ from: 0, to: 10_000, path: '' }])
    expect(chapters(10_000)).toEqual([[0, 10_000, '/']])
    expect(chapters(10_000, view('/', 0), view('/', 5000))).toEqual([[0, 10_000, '/']])
  })

  it('leaves no hole at the start, where nothing could be played', () => {
    expect(chaptersOf([{ from: 4000, path: '/cart' }], 10_000)).toEqual([{ from: 0, to: 10_000, path: '/cart' }])
  })

  it('leaves out what is too short to see', () => {
    const events = [view('/redirect', 5000), view('/cart', 5050), view('/thanks', 9990)]
    expect(chapters(10_000, ...events)).toEqual([
      [0, 5000, '/'],
      [5000, 10_000, '/cart'],
    ])
  })
})
