import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventFilterSchema, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { type Annotation, ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { toProtoEventFilters } from '@/components/event-filters/filter-proto'
import { annotationsRevisionAtom } from '@/data/annotations.atoms'
import { readFilterQueryParams } from '@/hooks/use-filter-query-params'
import { rpc } from '@/test/annotations-rpc'
import { plainEvent } from '@/test/goal-events'
import { CALL, counts, goal, have, held, inAcme, mount, PAID, PRICING, suggest } from '@/test/goals'
import { trackFeature } from '@/test/goals-rpc'
import { asks, opened } from '@/test/insights-address'
import { contentNote, goalSurgeNote } from '@/test/pug-notes'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'
import { inZoneAsync } from '@/test/timezone'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { goalsRPC, insightsRPC } = await import('@/test/goals-rpc')
  const { ideasRPC } = await import('@/test/ideas-rpc')
  const { rpc } = await import('@/test/annotations-rpc')
  return {
    goalsRPCAtom: atom(goalsRPC),
    insightsRPCAtom: atom(insightsRPC),
    ideasRPCAtom: atom(ideasRPC),
    annotationsRPCAtom: atom(rpc),
  }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: (await import('@/test/goals-rpc')).trackFeature,
}))

const WHY =
  'Insights and Events show everyone who did it, while a goal counts only those who did it within a day of arriving.'

const nameOf = (name: string) => screen.getByRole('button', { name })
const cellsOf = (name: string) => within(nameOf(name).closest('tr') as HTMLElement).getAllByRole('cell')
const arrowOf = (name: string) => cellsOf(name)[4].querySelector('[class*="lucide-chevron"]') as HTMLElement
const isOpen = (name: string) => nameOf(name).getAttribute('aria-expanded') === 'true'
const press = (element: Element) => act(async () => fireEvent.click(element))
const link = (name: string) => screen.getByRole('link', { name })
const addressOf = (name: string) => {
  const [path, search = ''] = (link(name).getAttribute('href') ?? '').split('?')
  return { path, search }
}

const notes = (...annotations: Annotation[]) => rpc.list.mockResolvedValue(create(ListResponseSchema, { annotations }))
// A surge of which so many reached the goal, or as pug counted it unless fields say otherwise.
const surge = (did: number | undefined, fields = {}) =>
  goalSurgeNote('forum.example', 200, [{ id: PRICING.id, etag: PRICING.etag, name: 'Pricing', did, ...fields }])

beforeEach(() => {
  vi.resetAllMocks()
  suggest()
  notes()
  vi.setSystemTime(new Date('2026-12-24T12:00:00Z'))
  window.history.replaceState(null, '', '/p/p1/goals')
})
afterEach(() => {
  vi.useRealTimers()
  window.getSelection()?.removeAllRanges()
})

const openOne = async (each = PRICING) => {
  have(each)
  await mount()
  await press(nameOf(each.displayName))
}

describe('a goal', () => {
  it('opens and closes by a press anywhere in its row', async () => {
    have(PRICING, CALL)
    await mount()
    expect(isOpen('Pricing')).toBe(false)
    expect(screen.queryByRole('link', { name: 'See events' })).toBeNull()

    await press(cellsOf('Pricing')[3])
    expect([isOpen('Pricing'), isOpen('Call us')]).toEqual([true, false])
    expect(link('See events')).toBeTruthy()

    await press(arrowOf('Pricing'))
    expect(isOpen('Pricing')).toBe(false)
    expect(window.location.search).toBe('')
  })

  // The keyboard's way in. Enter on it is a press, which goes on to the row.
  it('opens by its name', async () => {
    await openOne()
    expect(isOpen('Pricing')).toBe(true)
  })

  it('is not opened by its own buttons', async () => {
    have(PRICING)
    await mount()

    await press(nameOf('Remove Pricing'))
    expect(isOpen('Pricing')).toBe(false)

    await press(nameOf('Edit Pricing'))
    await press(nameOf('Cancel'))
    expect(isOpen('Pricing')).toBe(false)
  })

  // Beside the arrow, a question as long as the Russian one would stand over the count.
  it('leaves the room of its arrow to the question on a phone', async () => {
    have(PRICING)
    await mount()
    await screen.findByText('Pricing')
    expect(arrowOf('Pricing').getAttribute('class')).not.toContain('max-sm:hidden')

    await press(nameOf('Remove Pricing'))
    expect(arrowOf('Pricing').getAttribute('class')).toContain('max-sm:hidden')
  })

  it('stays closed as some of its row is selected, and opens by its name all the same', async () => {
    have(PRICING)
    await mount()
    window.getSelection()?.selectAllChildren(cellsOf('Pricing')[2])
    await press(cellsOf('Pricing')[2])
    expect(isOpen('Pricing')).toBe(false)

    await press(nameOf('Pricing'))
    expect(isOpen('Pricing')).toBe(true)
  })

  it('opens for a viewer, too', async () => {
    have(PRICING)
    await mount(inAcme(OrgRole.VIEWER))
    await press(nameOf('Pricing'))
    expect(link('Open in Insights')).toBeTruthy()
  })

  it('is as it was after its form has been open', async () => {
    await openOne()
    await press(nameOf('Edit Pricing'))
    await press(nameOf('Cancel'))
    expect(isOpen('Pricing')).toBe(true)
  })

  // Back from a chart leads to the address the page had.
  it('is still open on the way back', async () => {
    have(PRICING, CALL, PAID)
    await mount()
    for (const name of ['Pricing', 'Call us', 'Paid', 'Call us']) await press(nameOf(name))
    cleanup()

    await mount()

    expect(['Pricing', 'Call us', 'Paid'].map(isOpen)).toEqual([true, false, true])
  })
})

describe('an open goal', () => {
  // 12:00 on December 24, so its thirtieth day before is November 24.
  const DAYS = { from: new Date('2026-11-24T00:00:00Z'), to: new Date('2026-12-24T12:00:00Z') }

  it.each([PRICING, CALL, PAID])('leads to a chart of the people who did it, each day: $displayName', async each => {
    await inZoneAsync('UTC', async () => {
      await openOne(each)

      const { path, search } = addressOf('Open in Insights')
      expect(path).toBe('/p/p1/insights')
      const { spec, timeRange } = opened(search)
      const people: MessageInitShape<typeof InsightQuerySpecSchema> = {
        insightType: InsightType.TRENDS,
        events: [{ event: each.event, aggregation: AggregationType.UNIQUE_USERS }],
        // That page sends it with no groups to join, too.
        filterGroupsOperator: LogicalOperator.AND,
        // A goal counts them, and that page leaves them out unless told to.
        includeCookieless: true,
      }
      expect(asks(spec)).toEqual(asks(create(InsightQuerySpecSchema, people)))
      expect(timeRange).toEqual(DAYS)
    })
  })

  it.each([PRICING, CALL, PAID])('leads to its events over the same days: $displayName', async each => {
    await inZoneAsync('UTC', async () => {
      await openOne(each)

      const { path, search } = addressOf('See events')
      expect(path).toBe('/p/p1/events')
      const { eventFilters, propFilters, timeRange } = readFilterQueryParams(`?${search}`)
      const listed = toProtoEventFilters(eventFilters).map(event => plainEvent(create(EventFilterSchema, event)))
      expect(listed).toEqual([each.event && plainEvent(each.event)])
      expect(propFilters).toEqual([])
      expect(timeRange).toEqual(DAYS)
    })
  })

  it('says why those pages show others than it counts', async () => {
    await openOne()
    expect(screen.getByText(WHY)).toBeTruthy()
  })

  // Its own line says how many did it, and why none of them count.
  it('says it once where nobody counts', async () => {
    have(goal({ ...PRICING, counts: counts(50n, 0n) }))
    await mount()
    await press(screen.getByText(/^50 people opened this page, but all of them landed on it/))
    expect(link('See events')).toBeTruthy()
    expect(screen.queryByText(WHY)).toBeNull()
  })

  it.each([
    ['Open in Insights', { featureId: 'goals.open_insights', featureName: 'Open goal in Insights' }],
    ['See events', { featureId: 'goals.see_events', featureName: 'See goal events' }],
    ['See notes', { featureId: 'goals.see_notes', featureName: 'See goal notes' }],
  ])('counts a use of %s', async (name, feature) => {
    notes(surge(14))
    await openOne()
    await press(await screen.findByRole('link', { name }))
    expect(trackFeature.mock.calls).toEqual([[feature]])
  })

  // Or Insights could go on from the chart it had.
  it('marks the chart as one to open anew', async () => {
    await openOne()
    await press(link('Open in Insights'))
    expect(window.history.state).toEqual({ openedChart: expect.any(Number) })
  })

  it('prints as a closed one does', async () => {
    notes(surge(14))
    await openOne()
    const seeNotes = await screen.findByText('See notes')
    for (const shown of [arrowOf('Pricing'), link('Open in Insights'), seeNotes, screen.getByText(WHY)]) {
      expect(shown.closest('[class*="print:hidden"]')).toBeTruthy()
    }
  })

  it('marks its own text', async () => {
    speakTestLanguage()
    notes(surge(14))
    await openOne()
    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(3))
    // The project's own words, in the labels of the buttons.
    expect(unmarkedTexts()).toEqual(['Pricing'])
  })
})

describe('the way to the notes', () => {
  const seeNotes = () => screen.queryByRole('link', { name: 'See notes' })

  it.each([
    ['a surge', surge(14)],
    ['new content in an app', contentNote('Film', 400, [{ id: 'g1', etag: '1', name: 'Pricing', did: 14 }])],
  ])('goes by the goal that %s brought people to', async (_, note) => {
    notes(note)
    await openOne()
    expect((await screen.findByRole('link', { name: 'See notes' })).getAttribute('href')).toBe('/p/p1/notes?goal=g1')
  })

  it.each([
    ['there are none', []],
    ['one brought nobody', [surge(0)]],
    ["Pug couldn't tell", [surge(undefined)]],
    ['they reached another goal', [surge(14, { id: 'g2' })]],
    // It keeps its id, and the note what it counted.
    ['the goal has changed since', [surge(14, { etag: '0' })]],
  ])('is not there where %s', async (_, annotations) => {
    notes(...annotations)
    await openOne()
    await waitFor(() => expect(rpc.list).toHaveBeenCalled())
    await act(async () => {})
    expect(link('See events')).toBeTruthy()
    expect(seeNotes()).toBeNull()
  })

  it('is not there where they cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rpc.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await openOne()
    await waitFor(() => expect(rpc.list).toHaveBeenCalled())
    await act(async () => {})
    expect(link('See events')).toBeTruthy()
    expect(seeNotes()).toBeNull()
  })

  it('is there once a note says so, as soon as a goal is opened again', async () => {
    await openOne()
    await waitFor(() => expect(rpc.list).toHaveBeenCalled())
    await press(nameOf('Pricing'))

    notes(surge(14))
    await press(nameOf('Pricing'))

    expect(await screen.findByRole('link', { name: 'See notes' })).toBeTruthy()
  })

  it('reads the notes that page opens on, once, and none before a goal is open', async () => {
    await inZoneAsync('UTC', async () => {
      notes(surge(14))
      have(PRICING, CALL)
      await mount()
      expect(rpc.list).not.toHaveBeenCalled()

      await press(nameOf('Pricing'))
      await press(nameOf('Call us'))
      await screen.findByRole('link', { name: 'See notes' })

      expect(rpc.list).toHaveBeenCalledOnce()
      const [{ startTime, endTime }, options] = rpc.list.mock.calls[0]
      expect([startTime, endTime].map(timestampDate)).toEqual([
        new Date('2026-09-25T00:00:00Z'),
        new Date('2100-01-01T00:00:00Z'),
      ])
      expect(options).toEqual({ headers: { 'x-project-id': 'p1' } })
    })
  })

  // As one that is held would, once a note has changed.
  it('does not read them again by itself', async () => {
    have(PRICING)
    const store = await mount()
    await press(nameOf('Pricing'))
    await waitFor(() => expect(rpc.list).toHaveBeenCalled())

    await act(async () => store.set(annotationsRevisionAtom, revision => revision + 1))

    expect(rpc.list).toHaveBeenCalledOnce()
  })

  describe('where they come in pages', () => {
    const FIRST = create(ListResponseSchema, { nextPageToken: 'more' })

    it('goes by all of them', async () => {
      notes(surge(14))
      rpc.list.mockResolvedValueOnce(FIRST)
      await openOne()
      expect(await screen.findByRole('link', { name: 'See notes' })).toBeTruthy()
    })

    it.each([
      ['the goal is closed', () => press(nameOf('Pricing'))],
      ['the page is left', async () => cleanup()],
    ])('reads no more once %s', async (_, leave) => {
      const first = held()
      rpc.list.mockReturnValueOnce(first.call)
      await openOne()
      await waitFor(() => expect(rpc.list).toHaveBeenCalled())

      await leave()
      await first.land(FIRST)

      expect(rpc.list).toHaveBeenCalledOnce()
    })
  })
})

// A goal never counts bots, and those pages show nothing else of such an event.
it('stays closed for what only bots do, whatever the address says', async () => {
  window.history.replaceState(null, '', '/p/p1/goals?open=g5')
  have(goal({ id: 'g5', displayName: 'Crawled', event: { kind: 'crawler_request' }, counts: counts(0n) }))
  await mount()
  await press(screen.getByText('Crawled'))
  expect(screen.queryByRole('button', { name: 'Crawled' })).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
  // Nor are the notes read for it, which would start a moment later.
  await act(() => new Promise(done => setTimeout(done, 10)))
  expect(rpc.list).not.toHaveBeenCalled()
})
