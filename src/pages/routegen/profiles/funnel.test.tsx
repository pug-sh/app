import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import {
  type Profile,
  ProfileListFunnelCountsSchema,
  ProfileListSort,
  ProfileSchema,
} from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { includeBotsAtom } from '@/data/bots.atoms'
import { type FunnelPeople, readFunnelPeople, writeFunnelPeople } from '@/lib/funnel-people'
import { toProtoTimeRange } from '@/lib/timestamp'
import { asks, opened } from '@/test/insights-address'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { READ, READ_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { sentence } from '@/test/sentence'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'

const { list, getFilterSchema, listSaved } = vi.hoisted(() => ({
  list: vi.fn(),
  getFilterSchema: vi.fn(),
  listSaved: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    profilesRPCAtom: atom({ list }),
    insightsRPCAtom: atom({ getFilterSchema }),
    savedEventsRPCAtom: atom({ list: listSaved }),
  }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const Profiles = (await import('./index.page')).default
const { PeopleNotes } = await import('./_funnel')

const { AND, OR } = LogicalOperator
const WEEK = { from: new Date(2026, 2, 1, 10, 30), to: new Date(2026, 2, 8) }
const onPro = { property: 'plan', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value: 'pro' }
const onFree = { ...onPro, value: 'free' }
const inIndia = { property: '$country', source: PropertySource.AUTO, operator: FilterOperator.EQUALS, value: 'IN' }

type SpecInit = Omit<MessageInitShape<typeof InsightQuerySpecSchema>, '$typeName' | '$unknown'>
const checkout = (over: SpecInit = {}) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.FUNNEL,
    events: ['product_viewed', 'added_to_cart', 'payment_started', 'order_paid'].map(kind => ({ event: { kind } })),
    conversionWindow: { seconds: 604_800n },
    ...over,
  })
// Whom the funnel lost before payment_started, unless a test says otherwise.
const people = (spec: SpecInit = {}, over: Partial<FunnelPeople> = {}): FunnelPeople => ({
  spec: checkout(spec),
  side: 'before',
  step: 3,
  ...over,
})

const anybody = (id: string) => create(ProfileSchema, { id })
const tried = (id: string, count: number, values: string[]) =>
  create(ProfileSchema, { id, funnelSummary: { count: BigInt(count), values } })

type Counts = { count?: number; persons?: number; cookieless?: number; crawlers?: number; deleted?: number }
const counted = ({ count = 300, persons = count, cookieless = 0, crawlers = 0, deleted = 0 }: Counts = {}) =>
  create(ProfileListFunnelCountsSchema, {
    count: BigInt(count),
    personCount: BigInt(persons),
    cookielessPersonCount: BigInt(cookieless),
    crawlerPersonCount: BigInt(crawlers),
    deletedPersonCount: BigInt(deleted),
  })

type Answer = { profiles?: Profile[]; next?: string; counts?: Counts | null }
const answer = ({ profiles = [anybody('ana'), anybody('bo')], next = '', counts = {} }: Answer = {}) =>
  list.mockImplementationOnce(async function* () {
    yield { profiles, nextPageToken: next, funnelCounts: counts ? counted(counts) : undefined }
  })

const visit = async (funnel: FunnelPeople | string, others: Record<string, string> = {}, store = createStore()) => {
  const fn = typeof funnel === 'string' ? funnel : writeFunnelPeople(funnel)
  const dates = { tf: String(WEEK.from.getTime()), tt: String(WEEK.to.getTime()) }
  window.history.replaceState(null, '', `/profiles?${new URLSearchParams({ fn, ...dates, ...others })}`)
  await act(async () => {
    render(
      <Provider store={store}>
        <Profiles />
      </Provider>,
    )
  })
  return store
}

const asked = () => list.mock.lastCall?.[0]
const inAddress = (key: string) => new URLSearchParams(window.location.search).get(key)
const press = (target: HTMLElement) => act(async () => void fireEvent.click(target))
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const says = (text: string) => screen.queryByText(sentence(text))
const heads = () => screen.getAllByRole('columnheader').map(({ textContent }) => textContent)
const listedNames = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map(row => within(row).getByRole('link').textContent)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 18, 10, 20, 30) })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  list.mockReset()
  getFilterSchema
    .mockReset()
    .mockResolvedValue(create(GetFilterSchemaResponseSchema, { events: [{ name: 'product_viewed' }] }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("a link to a funnel's people", () => {
  it('asks for whom the chart counted, with its whole query and to the second of its dates', async () => {
    const lost = people({
      events: [{ event: { kind: 'product_viewed', filters: [onPro] } }, { event: { kind: 'added_to_cart' } }],
      filterGroups: [{ operator: OR, filters: [onPro, inIndia] }],
      includeCookieless: true,
      sameProperties: ['order_id'],
    })
    answer()
    await visit({ ...lost, step: 2 })

    const { funnelCondition, eventCondition, ...request } = asked()
    expect(asks(funnelCondition.spec)).toEqual(asks(lost.spec))
    expect(funnelCondition).toMatchObject({ timeRange: toProtoTimeRange(WEEK), minStep: 1, maxStep: 1 })
    expect(eventCondition).toBeUndefined()
    expect(request).toMatchObject({ sort: ProfileListSort.LAST_SEEN, pageSize: 100, pageToken: '', includeBots: false })
    expect(listedNames()).toEqual(['ana', 'bo'])
  })

  it('says which step it is about, and the way there', async () => {
    answer()
    await visit(
      people(
        {
          events: [
            { event: { kind: 'product_viewed', filters: [onPro] } },
            { event: { kind: 'added_to_cart' } },
            { event: { kind: 'payment_started' } },
          ],
          breakdowns: [{ property: '$country' }],
          filterGroups: [{ operator: OR, filters: [onPro, onFree] }],
          sameProperties: ['order_id'],
        },
        { part: { $country: 'IN' } },
      ),
    )

    expect(button(/Dropped off before/).textContent).toBe('Dropped off before3. payment_started')
    const steps = screen.getAllByRole('listitem').map(({ textContent }) => textContent)
    expect(steps).toEqual(['product_viewed, plan pro', 'added_to_cart', 'payment_started'])
    const [way] = screen.getAllByRole('list')
    expect(way.parentElement?.textContent).toContain(
      ', within 7 days, once per order_id, country India, plan pro or plan free',
    )
  })

  it.each([
    [people({}, { side: 'completed' }), 'Completed3. payment_started', { minStep: 3 }],
    [
      people({ breakdowns: [{ property: 'payment_method' }], breakdownStep: 3 }, { side: 'never' }),
      'Never got to3. payment_started',
      { maxStep: 2 },
    ],
  ])('lists the other sides of a step: %#', async (side, chip, bounds) => {
    answer()
    await visit(side)
    expect(button(new RegExp(side.side === 'never' ? 'Never got to' : 'Completed')).textContent).toBe(chip)
    const { spec: _, timeRange: __, breakdown: ___, ...asksFor } = asked().funnelCondition
    expect(asksFor).toEqual(bounds)
  })

  it('goes to another step, from the first page and in the address', async () => {
    answer({ next: 'T1' })
    await visit(people())
    await press(button(/Dropped off before/))
    // Nobody drops off before the first.
    expect(screen.queryByRole('button', { name: '1. product_viewed' })).toBeNull()
    answer({ profiles: [anybody('cy')], counts: { count: 280 } })
    await press(button('2. added_to_cart'))

    expect(asked()).toMatchObject({ pageToken: '', funnelCondition: { minStep: 1, maxStep: 1 } })
    expect(readFunnelPeople(inAddress('fn'))).toMatchObject({ side: 'before', step: 2 })
    expect(listedNames()).toEqual(['cy'])
  })

  it('goes back to everybody', async () => {
    answer()
    await visit(people())
    expect(screen.queryByRole('button', { name: 'Event' })).toBeNull()
    list.mockImplementationOnce(async function* () {
      yield { profiles: [anybody('dee')], nextPageToken: '' }
    })
    await press(button('Remove funnel'))

    expect(asked().funnelCondition).toBeUndefined()
    expect([inAddress('fn'), inAddress('tf'), inAddress('tt')]).toEqual([null, null, null])
    expect(listedNames()).toEqual(['dee'])
    expect(button('Event')).toBeTruthy()
    expect(screen.getByText("Visitors who haven't accepted tracking don't get a profile.")).toBeTruthy()
  })

  it("says so where the address doesn't hold a funnel", async () => {
    const warning = vi.spyOn(toast, 'warning')
    answer({ counts: null })
    await visit('{"side":"before","step":3')
    expect(asked().funnelCondition).toBeUndefined()
    expect(warning).toHaveBeenCalledWith('Could not restore funnel from URL', expect.anything())
  })

  it("has bots in it or not as its funnel does, and leaves the other lists' switch alone", async () => {
    const store = createStore()
    store.set(includeBotsAtom, true)
    answer()
    await visit(people(), {}, store)
    expect(asked()).toMatchObject({ includeBots: false, funnelCondition: { spec: { includeBots: false } } })

    answer()
    await press(button('Bots hidden'))
    expect(asked()).toMatchObject({ includeBots: true, funnelCondition: { spec: { includeBots: true } } })
    answer()
    await press(button('Bots shown'))
    expect(asked().includeBots).toBe(false)
    expect(store.get(includeBotsAtom)).toBe(true)
  })
})

describe('a funnel with a saved event', () => {
  const kinds = ['page_view', SIGNED_UP_KIND, 'purchase']
  const lost = people({ events: kinds.map(kind => ({ event: { kind } })), sameProperties: ['order_id'] }, { step: 2 })
  const way = () => screen.queryAllByRole('listitem').map(({ textContent }) => textContent)

  it('has its name everywhere, and asks by its id', async () => {
    listSaved.mockResolvedValue(create(ListResponseSchema, { savedEvents: [SIGNED_UP] }))
    answer({ counts: { count: 300, persons: 214 } })
    await visit(lost)
    expect(button(/Dropped off before/).textContent).toBe('Dropped off before2. Signed up')
    expect(way()).toEqual(['page_view', 'Signed up', 'purchase'])
    expect(says('300 order_id dropped off before Signed up, from 214 people.')).toBeTruthy()
    expect(asked().funnelCondition.spec.events[1].event.kind).toBe(SIGNED_UP_KIND)
  })

  it('waits for the name, and says what it is where there is none to be had', async () => {
    let fail = () => {}
    listSaved.mockReturnValue(new Promise((_, reject) => (fail = () => reject(new Error('down')))))
    answer()
    await visit(lost)
    expect(way()).toEqual([])
    expect(screen.queryByText(/@/)).toBeNull()

    await act(async () => fail())
    expect(way()).toEqual(['page_view', 'Saved event', 'purchase'])
  })
})

describe('Open in Insights', () => {
  const href = () => screen.getByRole('link', { name: 'Open in Insights' }).getAttribute('href') ?? ''

  // Insights includes them for that event by itself.
  it('brings no bots as a choice where the funnel has them for its saved event', async () => {
    listSaved.mockResolvedValue(create(ListResponseSchema, { savedEvents: [READ] }))
    const events = ['page_view', READ_KIND].map(kind => ({ event: { kind } }))
    answer()
    await visit(people({ events, includeBots: true }, { step: 2 }))
    expect(opened(href().split('?')[1]).spec).toMatchObject({ events, includeBots: false })
  })

  it('leads back to the funnel over the same time, with the filters on top', async () => {
    const lost = people({ filterGroups: [{ operator: AND, filters: [onPro] }], includeBots: true })
    answer()
    await visit(lost, { pf: JSON.stringify([{ kind: 'single', ...inIndia }]) })

    const { spec, timeRange, exactStart } = opened(href().split('?')[1])
    const both = [{ operator: AND, filters: [onPro, inIndia] }]
    expect(asks(spec)).toEqual(asks(checkout({ filterGroups: both, filterGroupsOperator: AND, includeBots: true })))
    expect(timeRange).toMatchObject(WEEK)
    expect(exactStart).toBe(true)
  })

  it("isn't there for a funnel that Insights can't draw", async () => {
    answer()
    await visit(people({ filterGroups: [{ operator: OR, filters: [onPro, inIndia] }] }))
    expect(screen.queryByRole('link', { name: 'Open in Insights' })).toBeNull()
  })
})

describe('the counts of a list', () => {
  const CONSENT = "haven't accepted tracking, so they can't be listed. Why?"

  it('say how many there are, through every page', async () => {
    answer({ next: 'T1' })
    await visit(people())
    expect(says('2 of 300')).toBeTruthy()

    answer({ profiles: [anybody('cy')], next: 'T2', counts: null })
    await press(button('Load more profiles'))
    expect(asked().pageToken).toBe('T1')
    expect(says('3 of 300')).toBeTruthy()

    answer({ profiles: [anybody('dee')], counts: null })
    await press(button('Load more profiles'))
    expect(says('4')).toBeTruthy()
  })

  it("don't know how many are left once filters are on top", async () => {
    answer({ next: 'T1' })
    await visit(people(), { pf: JSON.stringify([{ kind: 'single', ...inIndia }]) })
    expect(asked().filterGroups).toHaveLength(1)
    expect(says('2+')).toBeTruthy()
  })

  it('say nothing more where all of them are listed', async () => {
    answer({ next: 'T1' })
    await visit(people())
    expect(screen.queryByText(/of the 300|accepted tracking/)).toBeNull()
  })

  it.each<[Counts, string, string]>([
    [{ cookieless: 12 }, `12 of the 300 ${CONSENT}`, '2 of 288'],
    [{ cookieless: 1 }, `1 of the 300 ${CONSENT.replace("haven't", "hasn't")}`, '2 of 299'],
    [{ crawlers: 3 }, '3 of the 300 are AI crawlers, which are never listed.', '2 of 297'],
    [{ deleted: 2 }, '2 of the 300 have been deleted since.', '2 of 298'],
    [{ count: 12_300, cookieless: 1_200 }, `1,200 of the 12,300 ${CONSENT}`, '2 of 11,100'],
  ])('say why some are missing: %o', async (counts, line, heading) => {
    answer({ next: 'T1', counts })
    await visit(people())
    expect(says(line)).toBeTruthy()
    expect(says(heading)).toBeTruthy()
  })

  it.each<[Partial<FunnelPeople>, string]>([
    [{}, '300 order_id dropped off before payment_started, from 214 people.'],
    [{ side: 'completed' }, '300 order_id completed payment_started, from 214 people.'],
  ])('say how many people are behind the tries: %o', async (over, line) => {
    answer({ profiles: [tried('ana', 1, ['ord_1'])], next: 'T1', counts: { count: 300, persons: 214 } })
    await visit(people({ sameProperties: ['order_id'] }, over))
    expect(says(line)).toBeTruthy()
    expect(says('1 of 214')).toBeTruthy()
  })

  it('go on naming the step they are of while another one loads', async () => {
    answer({ next: 'T1', counts: { count: 300, persons: 214 } })
    await visit(people({ sameProperties: ['order_id'] }))
    list.mockImplementationOnce(async function* () {
      yield await new Promise(() => {})
    })
    await press(button(/Dropped off before/))
    await press(button('4. order_paid'))
    expect(says('300 order_id dropped off before payment_started, from 214 people.')).toBeTruthy()
  })

  it.each<[string, Counts, Counts, string]>([
    [
      'the tries',
      { count: 300, persons: 214 },
      { count: 41, persons: 38 },
      '41 order_id dropped off before payment_started, from 38 people.',
    ],
    ['who has no profile', { cookieless: 12 }, { count: 280, cookieless: 9 }, `9 of the 280 ${CONSENT}`],
  ])('say %s of the next answer, on a page that a browser has translated', (_, before, after, line) => {
    const notes = (counts: Counts) => {
      const funnel = { ...people({ sameProperties: ['order_id'] }), count: counts.count ?? 300 }
      return <PeopleNotes counted={{ funnel, counts: counted(counts) }} />
    }
    const { container, rerender } = render(notes(before))
    translatePage(container)
    rerender(notes(after))
    expect(container.textContent).toBe(line)
  })

  it('are under an empty list too', async () => {
    answer({ profiles: [], counts: { count: 12, cookieless: 12 } })
    await visit(people())
    expect(screen.getByText('No profiles match these filters')).toBeTruthy()
    expect(says(`12 of the 12 ${CONSENT}`)).toBeTruthy()
    expect(screen.queryByText("Visitors who haven't accepted tracking don't get a profile.")).toBeNull()
  })
})

describe('a funnel that counts each order once', () => {
  it('has the orders of each person beside the name', async () => {
    const values = Array.from({ length: 10 }, (_, i) => `ord_${i + 1}`)
    answer({ profiles: [tried('ana', 1, ['ord_7']), tried('bo', 12, values)], counts: { count: 13, persons: 2 } })
    await visit(people({ sameProperties: ['order_id'] }))

    expect(heads().slice(0, 3)).toEqual(['User', 'order_id', 'Country'])
    const cells = screen
      .getAllByRole('row')
      .slice(1)
      .map(row => within(row).getAllByRole('cell')[1])
    expect(cells.map(({ textContent }) => textContent)).toEqual(['ord_7', 'ord_1+11'])
    expect(cells.map(cell => cell.firstElementChild?.getAttribute('title'))).toEqual([
      'ord_7',
      `${values.join(', ')} and 2 more`,
    ])
  })

  it("doesn't show the orders of one step under another", async () => {
    answer({ profiles: [tried('ana', 1, ['ord_7'])], counts: { count: 1 } })
    await visit(people({ sameProperties: ['order_id'] }))
    list.mockImplementationOnce(async function* () {
      yield await new Promise(() => {})
    })
    await press(button(/Dropped off before/))
    await press(button('2. added_to_cart'))
    expect(listedNames()).toEqual(['ana'])
    expect(screen.queryByText('ord_7')).toBeNull()
  })
})

describe('a list that fails', () => {
  // Such a server lists everybody, since it drops what it doesn't know.
  it("says that the server can't do it yet, and lists nobody", async () => {
    answer({ counts: null })
    await visit(people())
    expect(screen.getByText("This server can't list a funnel's people yet")).toBeTruthy()
    expect(screen.queryByRole('row')).toBeNull()
  })

  it('says what to change where its dates hold too much', async () => {
    list.mockImplementationOnce(async function* () {
      yield await Promise.reject(refusedBecause('QUERY_TOO_SLOW'))
    })
    await visit(people())
    expect(
      screen.getByText('These dates hold too many events to list. Pick a shorter time range.', { selector: 'p' }),
    ).toBeTruthy()
  })
})

it('marks its own text', async () => {
  speakTestLanguage()
  answer({
    profiles: [tried('ana', 12, ['ord_1'])],
    next: 'T1',
    counts: { count: 300, persons: 214, cookieless: 12, crawlers: 3, deleted: 2 },
  })
  const split = {
    sameProperties: ['order_id'],
    breakdowns: [{ property: 'payment_method' }],
    filterGroups: [{ operator: OR, filters: [onPro, inIndia] }],
  }
  await visit(people(split, { part: { payment_method: 'upi' } }))
  expect(unmarkedTexts()).toEqual([])
})
