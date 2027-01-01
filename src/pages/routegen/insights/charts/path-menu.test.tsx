import { clone, create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import {
  InsightQuerySpecSchema,
  InsightType,
  UserFlowNode_Role,
  UserFlowQuery_NodeKind,
  UserFlowQuerySchema,
  UserFlowResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import type { PathPeople } from '@/lib/path-people'
import { asks } from '@/test/insights-address'
import { inBox } from '@/test/lay-out'
import { AFTER, BEFORE, DID_NOT, GOT_THERE, labelOf, VISITS } from '@/test/path-answers'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { buildSankeyData } from '../user-flow'

vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: vi.fn(),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}) }
})

const { PartLinksProvider } = await import('./part-links')
const { SankeyChart } = await import('./sankey-chart')

const { UNSPECIFIED, PICKED, CAME_BACK_LATER } = UserFlowNode_Role
const WEEK = { from: new Date(2026, 2, 1, 10, 30), to: new Date(2026, 2, 8) }

type Answer = Pick<typeof AFTER, 'query' | 'result'>
type SpecInit = MessageInitShape<typeof InsightQuerySpecSchema>

const specOf = ({ query }: Pick<Answer, 'query'>, over: SpecInit = {}) =>
  create(InsightQuerySpecSchema, { insightType: InsightType.USER_FLOW, userFlow: query, ...over })
const chart = (
  { query, result }: Answer,
  {
    onLeaveOut,
    spec = specOf({ query }),
  }: { onLeaveOut?: (name: string) => void; spec?: ReturnType<typeof specOf> } = {},
) => (
  <PartLinksProvider spec={spec} range={WEEK}>
    <SankeyChart data={buildSankeyData(result, query)} onLeaveOut={onLeaveOut} />
  </PartLinksProvider>
)
// On a shared page a chart leads nowhere.
const sharedChart = ({ query, result }: Answer) => (
  <PartLinksProvider spec={undefined} range={WEEK}>
    <SankeyChart data={buildSankeyData(result, query)} />
  </PartLinksProvider>
)

const all = (selector: string) => [...document.querySelectorAll<SVGElement>(`svg[role="img"] ${selector}`)]
const card = () => document.querySelector('[data-slot="tooltip-panel"]')?.textContent ?? ''
const step = (name: string, skip = 0) => all('[data-node]').filter(node => labelOf(node).startsWith(name))[skip]
const band = (title: string) =>
  all('[data-link]').find(shape => {
    fireEvent.mouseMove(shape, BY_MOUSE)
    return card().startsWith(title)
  }) as SVGElement

const BY_MOUSE = { detail: 1, clientX: 300, clientY: 200 }
const press = (shape: Element) => {
  fireEvent.mouseMove(shape, BY_MOUSE)
  fireEvent.pointerDown(shape, { pointerType: 'mouse' })
  fireEvent.click(shape, BY_MOUSE)
}
const items = () => within(screen.getByRole('menu')).getAllByRole('menuitem')
const texts = () => items().map(({ textContent }) => textContent)
const leadsTo = (item: HTMLElement) => {
  const { pathname, search } = new URL(item.getAttribute('href') ?? '', window.location.origin)
  const { pathPeople, eventFilters, timeRange, parseWarning } = readFilterQueryParams(search)
  const { spec, ...place } = pathPeople ?? ({} as Partial<PathPeople>)
  const bots = readIncludeBotsParam(search)
  return { pathname, spec: spec && asks(spec), place, eventFilters, timeRange, bots, parseWarning }
}
const places = () => items().map(item => leadsTo(item).place)

beforeEach(() => {
  vi.mocked(trackFeature).mockClear()
  inBox(1000)
})

describe('pressing a step of a path', () => {
  it('leads to who did it, and to who did nothing after it, by the whole query of the chart', () => {
    const spec = specOf(AFTER, {
      includeBots: true,
      filterGroups: [{ filters: [{ property: '$os', operator: 1, value: 'iOS' }] }],
    })
    render(chart(AFTER, { spec }))
    press(step('faq_opened'))

    expect(screen.getByRole('menu', { name: 'faq_opened' })).toBeTruthy()
    expect(texts()).toEqual(['See who did it here200', 'See who did nothing after it88'])
    const faq = { depth: 1, label: 'faq_opened', role: UNSPECIFIED }
    const of = (place: Omit<PathPeople, 'spec'>) => ({
      pathname: '/profiles',
      spec: asks(spec),
      place,
      eventFilters: [],
      timeRange: WEEK,
      // The flow's own query says it.
      bots: false,
      parseWarning: null,
    })
    expect(items().map(leadsTo)).toEqual([of({ node: faq }), of({ node: faq, ended: true })])
  })

  it('leads to who did nothing before it, in what led to an event', () => {
    render(chart(BEFORE))
    press(step('checkout_started'))
    expect(texts()).toEqual(['See who did it here600', 'See who did nothing before it60'])
  })

  it('leads to who did the event itself', () => {
    render(chart(AFTER))
    press(step('price_list_opened'))
    expect(texts()).toEqual(['See who did it here1,000', 'See who did nothing after it200'])
    const node = { depth: 0, label: 'price_list_opened', role: PICKED }
    expect(places()).toEqual([{ node }, { node, ended: true }])
  })

  it('leaves out who did nothing else where there is nobody', () => {
    render(chart(GOT_THERE))
    press(step('cart_added'))
    expect(texts()).toEqual(['See who did it here200'])
  })

  it('leads to who came back later', () => {
    render(chart(DID_NOT))
    press(step('came back later'))
    expect(texts()).toEqual(['See who came back later100'])
    expect(places()).toEqual([{ node: { depth: 1, label: '$came_back_later', role: CAME_BACK_LATER } }])
  })

  it('leads from a band to who went from the one to the other', () => {
    render(chart(AFTER))
    press(band('faq_opened → price_list_opened'))
    expect(screen.getByRole('menu', { name: 'faq_opened → price_list_opened' })).toBeTruthy()
    expect(texts()).toEqual(['See who went on like this112'])
    expect(places()).toEqual([
      {
        node: { depth: 1, label: 'faq_opened', role: UNSPECIFIED },
        next: { depth: 2, label: 'price_list_opened', role: UNSPECIFIED },
      },
    ])
  })

  // No list has the people of several steps together.
  it.each<[string, Answer, () => Element]>([
    ['others', AFTER, () => step('(others)')],
    ['a band to them', AFTER, () => band('cart_added → (others)')],
    ['more steps', GOT_THERE, () => step('more steps')],
    ['those who are there already', GOT_THERE, () => step('purchase')],
    ['a band to the event past more steps', GOT_THERE, () => band('more steps → purchase')],
  ])('has no menu for %s', (_, answer, shape) => {
    render(chart(answer))
    press(shape())
    expect(screen.queryByRole('menu')).toBeNull()
    // What it says stays.
    expect(card()).not.toBe('')
  })

  // A visit is no person, and an older server doesn't say how many there are.
  it.each([
    ['of visits', VISITS],
    ['of an older server', { ...VISITS, result: { ...VISITS.result, total: undefined } as never }],
  ])('has none for a flow %s', (_, answer) => {
    render(chart(answer))
    press(step('faq_opened'))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('makes room for the menu, and shows the numbers again after it', async () => {
    render(chart(AFTER))
    press(step('faq_opened'))
    await waitFor(() => expect(card()).toBe(''))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    fireEvent.mouseMove(step('faq_opened'), BY_MOUSE)
    expect(card()).toContain('faq_opened')
  })

  it('counts a use of it', async () => {
    render(chart(AFTER))
    press(step('faq_opened'))
    await act(async () => void fireEvent.click(items()[1]))
    const seePeople = { featureId: 'chart.see_people', featureName: 'See people' }
    expect(vi.mocked(trackFeature).mock.calls).toEqual([[seePeople, { openedFrom: 'step' }]])
  })

  it.each([
    [AFTER, 'faq_opened', BEFORE, ['See who did it here200', 'See who did nothing after it88']],
    [BEFORE, 'checkout_started', AFTER, ['See who did it here600', 'See who did nothing before it60']],
  ])('keeps what it opened for while a new answer comes in', (answer, name, next, says) => {
    const { rerender } = render(chart(answer))
    press(step(name))
    rerender(chart(next))
    expect(texts()).toEqual(says)
  })
})

describe('leaving a step out', () => {
  const menuOf = (answer: Answer, shape: () => Element) => {
    const onLeaveOut = vi.fn()
    const { unmount } = render(chart(answer, { onLeaveOut }))
    press(shape())
    const has = screen.queryByRole('menuitem', { name: 'Leave it out of the chart' })
    if (has) fireEvent.click(has)
    unmount()
    return onLeaveOut.mock.calls
  }

  it('is there for a step, by its name, and for nothing else', () => {
    expect(menuOf(AFTER, () => step('faq_opened'))).toEqual([['faq_opened']])
    // The event itself always stays, but it can be a later step too.
    expect(menuOf(AFTER, () => step('price_list_opened'))).toEqual([])
    expect(menuOf(AFTER, () => step('price_list_opened', 1))).toEqual([['price_list_opened']])
    expect(menuOf(AFTER, () => band('cart_added → checkout_started'))).toEqual([])
    expect(menuOf(AFTER, () => step('(others)'))).toEqual([])
    expect(menuOf(DID_NOT, () => step('came back later'))).toEqual([])
  })

  it('is all that a flow of visits has, since none of them is a person', () => {
    const { unmount } = render(chart(VISITS, { onLeaveOut: vi.fn() }))
    press(step('faq_opened'))
    expect(texts()).toEqual(['Leave it out of the chart'])
    unmount()
    expect(menuOf(VISITS, () => band('app_open → faq_opened'))).toEqual([])
    // Its first step is one as any other.
    expect(menuOf(VISITS, () => step('app_open'))).toEqual([['app_open']])
  })

  // By a property, with this value of it in the place of faq_opened. A spread would lose what the server left unsaid.
  const by = (nodeProperty: string, value: string): Answer => {
    const query = clone(UserFlowQuerySchema, AFTER.query)
    Object.assign(query, { nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty })
    const result = clone(UserFlowResultSchema, AFTER.result)
    for (const node of result.nodes) if (node.label === 'faq_opened') node.label = value
    return { query, result }
  }

  it('has the value that the server knows, not what the chart calls it', () => {
    const answer = by('$locale', 'pt-BR')
    const [, , { name }] = buildSankeyData(answer.result, answer.query).nodes
    expect(name).not.toBe('pt-BR')
    expect(menuOf(answer, () => step(name))).toEqual([['pt-BR']])
  })

  // A page's address can be that long.
  it('is not there for a step with a name that no request takes, nor is a list of its people', () => {
    const menuFor = (address: string) => {
      const { unmount } = render(chart(by('$url', address), { onLeaveOut: vi.fn() }))
      press(all('[data-node="2"]')[0])
      const has = screen.queryByRole('menu') ? texts() : undefined
      unmount()
      return has
    }
    const longest = `/faq?q=${'a'.repeat(1017)}`
    expect(menuFor(longest)).toEqual([
      'See who did it here200',
      'See who did nothing after it88',
      'Leave it out of the chart',
    ])
    expect(menuFor(`${longest}s`)).toBeUndefined()
  })

  it('has a chart that can be changed, but leads nowhere', () => {
    const onLeaveOut = vi.fn()
    render(<SankeyChart data={buildSankeyData(AFTER.result, AFTER.query)} onLeaveOut={onLeaveOut} />)
    press(step('faq_opened'))
    expect(texts()).toEqual(['Leave it out of the chart'])
  })
})

describe('without a mouse', () => {
  const buttons = () => screen.getAllByRole('button')
  const button = (text: string) => buttons().find(({ textContent }) => textContent?.startsWith(text)) as HTMLElement
  const focused = () => document.activeElement?.textContent
  const key = (name: string) => fireEvent.keyDown(document.activeElement as Element, { key: name })
  const stops = () => buttons().filter(({ tabIndex }) => tabIndex === 0)

  it('is one stop for the Tab key, with the arrow keys from step to step and on to the bands', () => {
    render(chart(AFTER))
    expect(stops()).toHaveLength(1)
    act(() => stops()[0].focus())
    expect(focused()).toMatch(/^price_list_opened: 1,000 people/)
    key('ArrowDown')
    expect(focused()).toMatch(/^cart_added, right after/)
    key('ArrowRight')
    key('ArrowRight')
    // Others lead nowhere.
    expect(focused()).toMatch(/^checkout_started, 2 after/)
    expect(stops().map(({ textContent }) => textContent)).toEqual([focused()])
    key('ArrowUp')
    expect(focused()).toMatch(/^faq_opened, right after/)
    key('ArrowLeft')
    expect(focused()).toMatch(/^cart_added, right after/)
    key('Home')
    key('ArrowLeft')
    expect(focused()).toMatch(/^price_list_opened: 1,000 people/)
    key('End')
    expect(focused()).toBe('faq_opened to price_list_opened: 112 people')
    key('ArrowRight')
    expect(focused()).toBe('faq_opened to price_list_opened: 112 people')
  })

  it('says how long before an event a step was', () => {
    render(chart(BEFORE))
    expect(
      buttons()
        .slice(0, 3)
        .map(({ textContent }) => textContent?.split(':')[0]),
    ).toEqual(['cart_added, 2 before', 'product_viewed, 2 before', 'checkout_started, right before'])
  })

  it('lights up in the chart what has the focus, with its numbers', async () => {
    render(chart(AFTER))
    act(() => button('faq_opened, right after').focus())
    expect(card()).toContain('88 did nothing after it')
    act(() => button('cart_added to checkout_started').focus())
    expect(card()).toContain('cart_added → checkout_started')
    act(() => (document.activeElement as HTMLElement).blur())
    await waitFor(() => expect(card()).toBe(''))
  })

  it('opens the menu on its first item, and gives the focus back', async () => {
    render(chart(AFTER))
    const faq = button('faq_opened, right after')
    act(() => faq.focus())
    // As a browser sends Enter on a button.
    fireEvent.click(faq)
    await waitFor(() => expect(document.activeElement).toBe(items()[0]))
    expect(texts()).toEqual(['See who did it here200', 'See who did nothing after it88'])
    fireEvent.keyDown(items()[0], { key: 'Escape' })
    await waitFor(() => expect(document.activeElement).toBe(faq))
  })
})

// A reader of a shared page may have no project to open.
it('has nothing to press on a shared page, and says the same', () => {
  render(sharedChart(AFTER))
  press(step('faq_opened'))
  expect(screen.queryByRole('menu')).toBeNull()
  expect(screen.queryAllByRole('button')).toEqual([])
  const said = screen.getAllByRole('listitem').map(({ textContent }) => textContent)
  expect(said).toContain('faq_opened, right after: 200 people (20%, 88 did nothing after it)')
})

it('marks its own text, and leaves the names of the events alone', () => {
  speakTestLanguage()
  render(chart(AFTER, { onLeaveOut: vi.fn() }))
  press(step('faq_opened'))
  // A drawing can't say which of its texts are names.
  expect(unmarkedTexts().sort()).toEqual(['cart_added', 'checkout_started', 'faq_opened', 'price_list_opened'])
  expect(texts()).toEqual([
    `${wide('See who did it here')}200`,
    `${wide('See who did nothing after it')}88`,
    wide('Leave it out of the chart'),
  ])
  expect(screen.getByRole('menu', { name: 'faq_opened' })).toBeTruthy()
})
