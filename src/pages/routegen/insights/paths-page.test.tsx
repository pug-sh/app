import { create } from '@bufbuild/protobuf'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackEvent } from '@/analytics/pug'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  Granularity,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
  type UserFlowQuery,
  UserFlowResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { pathsEntry } from '@/lib/page-entry'
import { validator } from '@/network/validator'
import { AFTER, BEFORE, DID_NOT, GOT_THERE, VISITS } from '@/test/path-answers'

const { rpc, downloadBlob } = vi.hoisted(() => ({
  rpc: { query: vi.fn(), getFilterSchema: vi.fn(), list: vi.fn(), addTiles: vi.fn() },
  downloadBlob: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom(rpc), dashboardsRPCAtom: atom(rpc) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})
vi.mock('@/lib/capture-chart', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/capture-chart')>()),
  downloadBlob,
}))
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackEvent: vi.fn(),
}))

const Insights = (await import('./index.page')).default

type Answer = Pick<typeof AFTER, 'query' | 'result'>

// As the server answers: the side that was asked for, of the event that was.
const answerOf = ({ after, before, didNotArrive }: UserFlowQuery): Answer => {
  if (after && before) return didNotArrive ? DID_NOT : GOT_THERE
  if (before) return BEFORE
  return after ? AFTER : VISITS
}
const NOTHING = { kind: '', filters: [] }
const event = (kind: string) => ({ kind, filters: [] })
const EVENTS = { from: event('price_list_opened'), to: event('purchase') }

const draw = async (store = createStore()) => {
  await act(async () => {
    render(
      <Provider store={store}>
        <Insights />
      </Provider>,
    )
  })
}
const open = async (uf: object, state: object | null = null, store = createStore()) => {
  const flow = { nodeKind: 1, nodeProperty: '', groupBy: 1, scope: NOTHING, ...uf }
  const search = new URLSearchParams({
    it: String(InsightType.USER_FLOW),
    gr: String(Granularity.DAY),
    tf: String(Date.UTC(2026, 0, 6)),
    tt: String(Date.UTC(2026, 0, 11) - 1),
    uf: JSON.stringify(flow),
  })
  window.history.replaceState(state, '', `/insights?${search}`)
  await draw(store)
}

const requests = () => rpc.query.mock.calls.map(([request]) => request as QueryRequest)
const asked = () => requests().at(-1)?.spec?.userFlow
const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const select = async (chip: string | RegExp, option: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name: chip }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: option })))
}

beforeEach(() => {
  clearSchemaCache()
  rpc.getFilterSchema.mockReset().mockResolvedValue(
    create(GetFilterSchemaResponseSchema, {
      events: ['price_list_opened', 'cart_added', 'purchase'].map(name => ({ name })),
      customPropertyKeys: [{ name: 'list', count: 5n }],
    }),
  )
  rpc.query.mockReset().mockImplementation(async ({ spec }: QueryRequest) => {
    if (!spec?.userFlow) return create(QueryResponseSchema)
    return create(QueryResponseSchema, { result: { case: 'userFlow', value: answerOf(spec.userFlow).result } })
  })
  rpc.list.mockReset().mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockReset().mockResolvedValue({ tiles: [] })
  downloadBlob.mockReset()
  vi.mocked(trackEvent).mockReset()
})

describe('the paths of an event', () => {
  it('ask nothing until the event is picked, and then once', async () => {
    await open({ form: 'after' })
    expect(await screen.findByText('Pick an event to start')).toBeTruthy()
    expect(requests()).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Event' }))
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: /price_list_opened/ })))
    await screen.findByText('nothing after 20%')
    expect(requests()).toHaveLength(1)
    const { after, before, within } = asked() ?? {}
    expect([after?.kind, before, within]).toEqual(['price_list_opened', undefined, undefined])
    expect(validator.validate(QueryRequestSchema, requests()[0]).kind).toBe('valid')
    expect(vi.mocked(trackEvent)).toHaveBeenLastCalledWith(
      'insight_queried',
      expect.objectContaining({ insightType: 'user_flow', pathForm: 'after' }),
    )
  })

  it.each([
    ['start', 'Explore how sessions move between events'],
    ['after', 'See what people did after an event'],
    ['before', 'See what led people to an event'],
    ['between', 'See what people did between two events'],
  ])('say under the title what the chart is about: %s', async (form, says) => {
    await open({ form, ...EVENTS })
    expect(screen.getByText(says)).toBeTruthy()
  })

  it("take the filters of the chart from the event's own properties", async () => {
    await open({ form: 'before', ...EVENTS })
    const read = () => rpc.getFilterSchema.mock.calls.map(([{ eventKind }]) => eventKind)
    await waitFor(() => expect(read()).toContain('purchase'))
    expect(read()).not.toContain('price_list_opened')
  })

  it('go to the other side with the switch, in one request', async () => {
    await open({ form: 'between', ...EVENTS, within: 604_800 })
    fireEvent.click(await screen.findByRole('button', { name: /^Didn't/ }))
    await screen.findByText(/^nothing after/)

    expect(requests().map(({ spec }) => spec?.userFlow?.didNotArrive)).toEqual([false, true])
    // The address opens the same side again.
    expect(new URLSearchParams(window.location.search).get('uf')).toContain('"didNotArrive":true')
  })

  it('come back from a server that is older as what they are', async () => {
    const [first, second] = AFTER.result.nodes
    const visits = create(UserFlowResultSchema, {
      nodes: [first, second],
      links: [{ source: first.id, target: second.id, value: 9n }],
    })
    rpc.query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'userFlow', value: visits } }))
    await open({ form: 'after', ...EVENTS })

    expect(await screen.findByText("This server doesn't support this kind of chart yet")).toBeTruthy()
    for (const name of ['Download CSV', 'Share', 'Add to dashboard']) expect(button(name), name).toBeNull()
  })

  it.each([
    ['after', 'Nobody did this event in this period'],
    ['between', 'Nobody did the first event in this period'],
  ])('say so where nobody did the event: %s', async (form, says) => {
    const nobody = create(UserFlowResultSchema, { total: 0n })
    rpc.query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'userFlow', value: nobody } }))
    await open({ form, ...EVENTS })
    expect(await screen.findByText(says)).toBeTruthy()
    expect(button(/^Got there/)).toBeNull()
  })

  it('no longer say that nobody got there once something else is asked', async () => {
    const nobody = create(UserFlowResultSchema, { total: 1000n, arrived: 0n })
    rpc.query.mockResolvedValueOnce(create(QueryResponseSchema, { result: { case: 'userFlow', value: nobody } }))
    await open({ form: 'between', ...EVENTS })
    expect(await screen.findByText('Nobody got there')).toBeTruthy()

    let answer: (response: object) => void = () => {}
    rpc.query.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    fireEvent.click(screen.getByRole('button', { name: 'purchase' }))
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: /cart_added/ })))
    expect(screen.queryByText('Nobody got there')).toBeNull()
    expect(button(/^Got there/)).toBeTruthy()

    await waitFor(() => expect(asked()).toMatchObject({ before: { kind: 'cart_added' } }))
    await act(async () => answer(create(QueryResponseSchema, { result: { case: 'userFlow', value: nobody } })))
    expect(await screen.findByText('Nobody got there')).toBeTruthy()
  })

  // The chart of the lists is there until that of the events comes in.
  it('leave no step out by a name from other steps', async () => {
    const leaveOut = () => screen.queryByRole('menuitem', { name: 'Leave it out of the chart' })
    // happy-dom has a space after a span.
    const openMenu = async () =>
      fireEvent.click(await screen.findByRole('button', { name: /^faq_opened ?, right after/ }))
    await open({ form: 'after', ...EVENTS, nodeKind: 2, nodeProperty: 'list' })
    await openMenu()
    expect(leaveOut()).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    rpc.query.mockReturnValueOnce(new Promise(() => {}))
    await select(/^nodes/, 'Event kind')
    await openMenu()
    expect(screen.getByRole('menuitem', { name: /^See who did it here/ })).toBeTruthy()
    expect(leaveOut()).toBeNull()
  })

  it('leave no step out by such a name from a menu that was open before', async () => {
    await open({ form: 'after', ...EVENTS, nodeKind: 2, nodeProperty: 'list' })
    fireEvent.click(await screen.findByRole('button', { name: /^faq_opened ?, right after/ }))
    const leaveOut = screen.getByRole('menuitem', { name: 'Leave it out of the chart' })

    // A press outside of the menu would close it.
    fireEvent.click(screen.getByRole('button', { name: /^nodes/, hidden: true }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Event kind', hidden: true })))
    await waitFor(() => expect(asked()?.nodeKind).toBe(1))
    expect(leaveOut.isConnected).toBe(true)
    await act(async () => fireEvent.click(leaveOut))
    expect(button(/again$/)).toBeNull()
    expect(asked()?.leaveOut).toEqual([])
  })

  // Files of how visits start are read by their head, which has always been this one.
  it.each([
    ['after', 'From step,From,To step,To,People', '1,price_list_opened,2,cart_added,500'],
    ['start', 'From step,From,To step,To,Sessions', '1,page_view,2,price_list_opened,500'],
  ])('go into a file that says what it counts: %s', async (form, head, largest) => {
    await open({ form, ...EVENTS })
    fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }))
    const [blob] = downloadBlob.mock.calls[0] as [Blob]
    const lines = (await blob.text()).replace(/^\uFEFF/, '').split('\r\n')
    expect(lines.slice(0, 2)).toEqual([head, largest])
  })

  it.each([
    ['after', {}, 'What people did after price_list_opened'],
    ['before', {}, 'What people did before purchase'],
    ['between', {}, 'What people did between price_list_opened and purchase'],
    ['between', { didNotArrive: true }, 'What people did after price_list_opened instead of purchase'],
  ])('go to a dashboard under a name that says what they are: %s', async (form, more, name) => {
    await open({ form, ...EVENTS, ...more })
    fireEvent.click(await screen.findByRole('button', { name: 'Add to dashboard' }))
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Growth' })))
    expect(rpc.addTiles.mock.calls[0]?.[0].tiles).toMatchObject([{ displayName: name }])
  })
})

describe('paths that a step of a funnel leads to', () => {
  const INSTEAD = { form: 'between', ...EVENTS, within: 604_800, didNotArrive: true }
  const SKIPPED = "This also counts people who skipped the funnel's earlier steps."
  const caption = async () => (await screen.findByText(/^Each person counts once/)).textContent

  it.each([true, false])("say so where they have people whom the funnel doesn't count: %s", async hasSkippers => {
    await open(INSTEAD, pathsEntry(hasSkippers))
    expect((await caption())?.includes(SKIPPED)).toBe(hasSkippers)
  })

  it('no longer say it of another event', async () => {
    await open(INSTEAD, pathsEntry(true))
    expect(await caption()).toContain(SKIPPED)
    fireEvent.click(screen.getByRole('button', { name: 'purchase' }))
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: /cart_added/ })))
    await waitFor(() => expect(asked()).toMatchObject({ before: { kind: 'cart_added' } }))
    expect(await caption()).not.toContain(SKIPPED)
  })

  it('say it again on the way back to them, and not after a reload', async () => {
    const tab = createStore()
    await open(INSTEAD, pathsEntry(true), tab)
    cleanup()
    await draw(tab)
    expect(await caption()).toContain(SKIPPED)

    // The browser has kept the entry, and what the tab remembered is gone.
    cleanup()
    await draw()
    expect(await caption()).not.toContain(SKIPPED)
  })
})

it('switches a flow from the start of a visit to the paths before an event', async () => {
  await open({})
  await waitFor(() => expect(requests()).toHaveLength(1))
  expect([asked()?.after, asked()?.before, asked()?.maxHops]).toEqual([undefined, undefined, 0])

  await select('from the start of a visit', /^before/)
  expect(await screen.findByText('Pick an event to start')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Event' }))
  await act(async () => fireEvent.click(await screen.findByRole('option', { name: /purchase/ })))

  expect(await screen.findByText('right before')).toBeTruthy()
  expect(requests()).toHaveLength(2)
  expect(asked()).toMatchObject({ before: { kind: 'purchase' }, maxHops: 0 })
})

it('leaves a step out of how visits start, also in its address', async () => {
  await open({})
  // happy-dom has a space after a span.
  fireEvent.click(await screen.findByRole('button', { name: /^app_open ?, Step 1/ }))
  await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: 'Leave it out of the chart' })))

  await waitFor(() => expect(asked()?.leaveOut).toEqual(['app_open']))
  expect(button('Show app_open again')).toBeTruthy()
  const uf = new URLSearchParams(window.location.search).get('uf')
  expect(JSON.parse(uf ?? '')).toMatchObject({ leaveOut: ['app_open'] })
})
