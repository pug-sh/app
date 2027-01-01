import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  InsightQuerySpecSchema,
  InsightType,
  UserFlowNode_Role,
  UserFlowQuery_NodeKind,
  type UserFlowQuerySchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { type Profile, ProfileListPathCountsSchema, ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { includeBotsAtom } from '@/data/bots.atoms'
import { type PathPeople, readPathPeople, writePathPeople } from '@/lib/path-people'
import { toProtoTimeRange } from '@/lib/timestamp'
import { asks, opened } from '@/test/insights-address'
import { sentence } from '@/test/sentence'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'

const { list, getFilterSchema } = vi.hoisted(() => ({ list: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { profilesRPCAtom: atom({ list }), insightsRPCAtom: atom({ getFilterSchema }) }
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

const { UNSPECIFIED, PICKED, CAME_BACK_LATER } = UserFlowNode_Role
const { AND, OR } = LogicalOperator
const WEEK = { from: new Date(2026, 2, 1, 10, 30), to: new Date(2026, 2, 8) }
const equals = { operator: FilterOperator.EQUALS }
const inIndia = { ...equals, property: '$country', source: PropertySource.AUTO, value: 'IN' }
const onPro = { ...equals, property: 'plan', source: PropertySource.CUSTOM, value: 'pro' }
const at = (url: string) => ({
  kind: 'page_view',
  filters: [{ ...equals, property: '$url', source: PropertySource.AUTO, value: url }],
})

const PRICE_LIST = { kind: 'price_list_opened' }
const PURCHASE = { kind: 'purchase' }
type SpecInit = Omit<MessageInitShape<typeof InsightQuerySpecSchema>, '$typeName' | '$unknown'>
type FlowInit = Omit<MessageInitShape<typeof UserFlowQuerySchema>, '$typeName' | '$unknown'>
const flow = (userFlow: FlowInit, over: SpecInit = {}) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.USER_FLOW,
    userFlow: { nodeKind: UserFlowQuery_NodeKind.EVENT_KIND, within: { seconds: 604_800n }, ...userFlow },
    ...over,
  })
const step = (depth: number, label: string, role = UNSPECIFIED) => ({ depth, label, role })
const FAQ = step(1, 'faq_opened')
// Who opened the FAQ right after the price list, unless a test says otherwise.
const people = (over: Partial<PathPeople> = {}): PathPeople => ({
  spec: flow({ after: PRICE_LIST }),
  node: FAQ,
  ...over,
})

const anybody = (id: string) => create(ProfileSchema, { id })
type Counts = { persons?: number; cookieless?: number; crawlers?: number; deleted?: number }
type Answer = { profiles?: Profile[]; next?: string; counts?: Counts | null }
const answer = ({ profiles = [anybody('ana'), anybody('bo')], next = '', counts = {} }: Answer = {}) =>
  list.mockImplementationOnce(async function* () {
    const { persons = 300, cookieless = 0, crawlers = 0, deleted = 0 } = counts ?? {}
    const pathCounts = create(ProfileListPathCountsSchema, {
      personCount: BigInt(persons),
      cookielessPersonCount: BigInt(cookieless),
      crawlerPersonCount: BigInt(crawlers),
      deletedPersonCount: BigInt(deleted),
    })
    yield { profiles, nextPageToken: next, pathCounts: counts ? pathCounts : undefined }
  })

const visit = async (path: PathPeople | string, others: Record<string, string> = {}, store = createStore()) => {
  const pn = typeof path === 'string' ? path : writePathPeople(path)
  const dates = { tf: String(WEEK.from.getTime()), tt: String(WEEK.to.getTime()) }
  window.history.replaceState(null, '', `/profiles?${new URLSearchParams({ pn, ...dates, ...others })}`)
  await act(async () => {
    render(
      <Provider store={store}>
        <Profiles />
      </Provider>,
    )
  })
}

const asked = () => list.mock.lastCall?.[0]
const inAddress = (key: string) => new URLSearchParams(window.location.search).get(key)
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))
const says = (text: string) => screen.queryByText(sentence(text))
const names = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map(row => row.querySelector('a')?.textContent)
// The entry over the list, without its dates.
const entry = () => {
  const { parentElement: box } = screen.getByRole('button', { name: 'Remove user flow' })
  const [place, , about] = [...(box?.firstElementChild?.children ?? [])]
  return [...[...place.children].map(({ textContent }) => textContent), about.textContent]
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 18, 10, 20, 30) })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  list.mockReset()
  getFilterSchema
    .mockReset()
    .mockResolvedValue(create(GetFilterSchemaResponseSchema, { events: [{ name: 'price_list_opened' }] }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a link to the people at a place in a user flow', () => {
  it('asks for whom the chart counted, with its whole query and to the second of its dates', async () => {
    const spec = flow(
      { after: PRICE_LIST, before: PURCHASE, didNotArrive: true, leaveOut: ['login'], maxHops: 7 },
      { filterGroups: [{ operator: OR, filters: [onPro, inIndia] }], includeCookieless: true },
    )
    answer()
    await visit(people({ spec, next: step(2, 'cart_added') }))

    const { pathCondition, funnelCondition, eventCondition, ...request } = asked()
    expect(asks(pathCondition.spec)).toEqual(asks(spec))
    expect(pathCondition).toMatchObject({
      timeRange: toProtoTimeRange(WEEK),
      node: FAQ,
      nextNode: step(2, 'cart_added'),
      ended: false,
    })
    expect([funnelCondition, eventCondition]).toEqual([undefined, undefined])
    expect(request).toMatchObject({ pageSize: 100, pageToken: '', includeBots: false })
    expect(names()).toEqual(['ana', 'bo'])
    expect(readPathPeople(inAddress('pn'))).toMatchObject({ node: FAQ, next: step(2, 'cart_added') })
  })

  it.each<[Partial<PathPeople>, string, string, string]>([
    [{}, 'right after', 'faq_opened', 'What people did after price_list_opened, within 7 days'],
    [
      { ended: true },
      'right after',
      'faq_opened, nothing after it',
      'What people did after price_list_opened, within 7 days',
    ],
    [
      { node: step(0, 'price_list_opened', PICKED), next: FAQ },
      'Event',
      'price_list_opened → faq_opened',
      'What people did after price_list_opened, within 7 days',
    ],
    [
      { spec: flow({ after: PRICE_LIST, within: undefined }), node: step(2, '$came_back_later', CAME_BACK_LATER) },
      '2 after',
      'came back later',
      'What people did after price_list_opened, in the same visit',
    ],
    [
      { spec: flow({ before: PURCHASE }), node: step(1, 'cart_added'), ended: true },
      '3 before',
      'cart_added, nothing before it',
      'What people did before purchase, within 7 days',
    ],
    [
      { spec: flow({ after: at('/prices'), before: at('/buy'), didNotArrive: true }) },
      'right after',
      'faq_opened',
      'What people did after page_view (url /prices) instead of page_view (url /buy), within 7 days',
    ],
    [
      {
        spec: flow(
          {
            after: PRICE_LIST,
            nodeKind: UserFlowQuery_NodeKind.PROPERTY,
            nodeProperty: '$url',
            scope: { kind: 'page_view' },
            leaveOut: ['/login', '/'],
          },
          { filterGroups: [{ operator: AND, filters: [inIndia] }] },
        ),
        node: step(1, '/faq'),
      },
      'right after',
      'url /faq',
      'What people did after price_list_opened, within 7 days, only page_view, without /login, /, country India',
    ],
  ])('says which place it is, and of which paths: %#', async (over, place, name, about) => {
    answer()
    await visit(people(over))
    expect(entry()).toEqual([place, name, about])
  })

  it('goes back to everybody', async () => {
    answer()
    await visit(people())
    expect(screen.queryByRole('button', { name: 'Event' })).toBeNull()
    list.mockImplementationOnce(async function* () {
      yield { profiles: [anybody('dee')], nextPageToken: '' }
    })
    await press('Remove user flow')

    expect(asked().pathCondition).toBeUndefined()
    expect([inAddress('pn'), inAddress('tf'), inAddress('tt')]).toEqual([null, null, null])
    expect(names()).toEqual(['dee'])
    expect(screen.getByRole('button', { name: 'Event' })).toBeTruthy()
  })

  it("says so where the address doesn't hold one", async () => {
    const warning = vi.spyOn(toast, 'warning')
    answer({ counts: null })
    await visit('{"node":{"depth":1}')
    expect(asked().pathCondition).toBeUndefined()
    expect(warning).toHaveBeenCalledWith('Could not restore user flow from URL', expect.anything())
  })

  it("has bots in it or not as its flow does, and leaves the other lists' switch alone", async () => {
    const store = createStore()
    store.set(includeBotsAtom, true)
    answer()
    await visit(people(), {}, store)
    expect(asked()).toMatchObject({ includeBots: false, pathCondition: { spec: { includeBots: false } } })
    answer()
    await press('Bots hidden')
    expect(asked()).toMatchObject({ includeBots: true, pathCondition: { spec: { includeBots: true }, node: FAQ } })
    expect(store.get(includeBotsAtom)).toBe(true)
  })

  it('leads back to the paths over the same time, with the filters on top', async () => {
    const spec = flow({ after: PRICE_LIST, maxHops: 7 }, { filterGroups: [{ operator: AND, filters: [onPro] }] })
    answer()
    await visit(people({ spec }), { pf: JSON.stringify([{ kind: 'single', ...inIndia }]) })

    const href = screen.getByRole('link', { name: 'Open in Insights' }).getAttribute('href') ?? ''
    const { spec: charted, timeRange, exactStart } = opened(href.split('?')[1])
    expect(charted.userFlow).toMatchObject({ after: PRICE_LIST, within: { seconds: 604_800n }, maxHops: 7 })
    expect(charted.filterGroups).toMatchObject([{ operator: AND, filters: [onPro, inIndia] }])
    expect(timeRange).toMatchObject(WEEK)
    expect(exactStart).toBe(true)
  })
})

describe('the counts of its list', () => {
  it('say how many there are and why some are missing, also under an empty list', async () => {
    answer({ next: 'T1', counts: { persons: 300, cookieless: 12, crawlers: 3, deleted: 2 } })
    await visit(people())
    expect(says('2 of 283')).toBeTruthy()
    expect(says("12 of the 300 haven't accepted tracking, so they can't be listed. Why?")).toBeTruthy()
    expect(says('3 of the 300 are AI crawlers, which are never listed.')).toBeTruthy()
    expect(says('2 of the 300 have been deleted since.')).toBeTruthy()

    answer({ profiles: [], counts: { persons: 4, cookieless: 4 } })
    await press('Bots hidden')
    expect(says("4 of the 4 haven't accepted tracking, so they can't be listed. Why?")).toBeTruthy()
  })

  // Such a server lists everybody, since it drops what it doesn't know.
  it('are missing on a server from before, so nobody is listed', async () => {
    answer({ counts: null })
    await visit(people())
    expect(screen.getByText("This server can't list the people of a user flow yet")).toBeTruthy()
    expect(screen.queryByRole('row')).toBeNull()
  })
})

it('marks its own text', async () => {
  speakTestLanguage()
  const spec = flow({ before: PURCHASE, within: undefined, scope: { kind: 'page_view' }, leaveOut: ['login'] })
  answer({ next: 'T1', counts: { persons: 300, cookieless: 12, crawlers: 3, deleted: 2 } })
  await visit(people({ spec, ended: true }))
  expect(unmarkedTexts()).toEqual([])
})
