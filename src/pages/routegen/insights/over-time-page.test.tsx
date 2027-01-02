import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { CreateRequestSchema, InsightShareSchema } from '@/api/genproto/dashboard/insightshares/v1/insightshares_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  Granularity,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { tsToDate } from '@/lib/timestamp'
import { validator } from '@/network/validator'
import { clickFound } from '@/test/click-found'
import { answerByDay, KINDS } from '@/test/funnel-points'
import { plotBox, plotOf } from '@/test/note-charts'
import { translatePage } from '@/test/page-translator'
import { sentence } from '@/test/sentence'

const { rpc, downloadBlob } = vi.hoisted(() => ({
  rpc: { query: vi.fn(), getFilterSchema: vi.fn(), list: vi.fn(), addTiles: vi.fn(), create: vi.fn() },
  downloadBlob: vi.fn(),
}))
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))
vi.mock('@/lib/capture-chart', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/capture-chart')>()),
  downloadBlob,
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom(rpc), dashboardsRPCAtom: atom(rpc), insightSharesRPCAtom: atom(rpc) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const { atom } = await import('jotai')
  return {
    ...(await importOriginal<typeof import('@/data/workspace.atoms')>()),
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default

const NOW = new Date('2026-12-30T12:00:00Z')
const [DAY, WEEK] = [86_400n, 604_800n]
const OVER_TIME = 'fo=1'

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const open = async (...more: string[]) => {
  const steps = KINDS.map(kind => ({ kind, filters: [] }))
  // Of two for the same, the first counts.
  const search = [`it=${InsightType.FUNNEL}`, ...more, param('ef', steps)].join('&')
  window.history.replaceState(null, '', `/insights?${search}`)
  const view = render(
    <Provider store={createStore()}>
      <Insights />
    </Provider>,
  )
  await waitFor(() => expect(rpc.query).toHaveBeenCalled())
  return view
}
// Every answer lists all of the project's events, as the server's do.
const sent = (...names: string[]) =>
  create(GetFilterSchemaResponseSchema, { events: names.map(name => ({ name, count: 5n })) })
const asked = (): QueryRequest => rpc.query.mock.lastCall?.[0]
const limitAsked = () => asked().spec?.conversionWindow?.seconds
const inAddress = (key: string) => new URLSearchParams(window.location.search).get(key)

const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const press = async (name: string | RegExp) => {
  const found = await screen.findByRole('button', { name })
  await act(async () => fireEvent.click(found))
}
// Picks from the chip that says so now.
const pick = async (chip: string | RegExp, option: string | RegExp) => {
  await press(chip)
  await press(option)
}
const drawn = (limit: string) => screen.findByText(`app_open → purchase within ${limit}`)

beforeEach(() => {
  vi.resetAllMocks()
  clearSchemaCache()
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  rpc.getFilterSchema.mockResolvedValue(sent(...KINDS))
  rpc.query.mockImplementation(async (request: QueryRequest) => answerByDay(request))
  rpc.list.mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockResolvedValue({ tiles: [] })
  rpc.create.mockResolvedValue({ insightShare: create(InsightShareSchema, { id: 'l1', shareId: 'share-l1' }) })
})
afterEach(() => vi.useRealTimers())

it('is a view of a funnel, which asks for the rate of each day', async () => {
  await open('ft=1')
  expect(asked().spec).toMatchObject({ includePoints: false, includeStepTiming: true })
  await pick('view Conversion', 'Over time')
  expect(await drawn('1 day')).toBeTruthy()
  expect(asked().spec).toMatchObject({ includePoints: true, includeStepTiming: false })
  expect(limitAsked()).toBeUndefined()
  expect(validator.validate(QueryRequestSchema, asked()).kind).toBe('valid')
  expect(inAddress('fo')).toBe('1')
  for (const chip of ['granularity Day', 'compare Off', 'analysis None', /^notes/]) expect(button(chip)).toBeTruthy()
  expect(button(/^Step timing/)).toBeNull()

  await pick('view Over time', 'Conversion')
  await waitFor(() => expect(asked().spec).toMatchObject({ includePoints: false, includeStepTiming: true }))
  // The funnel's own number would change with it.
  expect(limitAsked()).toBeUndefined()
  expect(inAddress('fo')).toBeNull()
  expect(button(/^granularity/)).toBeNull()
})

it('needs a second step', async () => {
  await open(OVER_TIME)
  await drawn('1 day')
  await act(async () => fireEvent.click(document.querySelectorAll('button:has(.lucide-x)')[1]))
  await waitFor(() => expect(asked().spec?.events).toHaveLength(1))
  expect(asked().spec?.includePoints).toBe(false)
  expect(validator.validate(QueryRequestSchema, asked()).kind).toBe('valid')
  expect([button(/^view/), button(/^granularity/)]).toEqual([null, null])
})

it('says below the chart which event has never come in', async () => {
  rpc.getFilterSchema.mockResolvedValue(sent(KINDS[0]))
  rpc.query.mockImplementation(async (request: QueryRequest) => {
    const answer = answerByDay(request)
    if (answer.result.case !== 'funnel') return answer
    const [{ steps, points }] = answer.result.value.series
    steps[1].total = 0
    for (const point of points) point.convertedCount = 0n
    return answer
  })
  await open(OVER_TIME)
  expect(await drawn('1 day')).toBeTruthy()
  expect(await screen.findByText(sentence('No purchase events yet'))).toBeTruthy()
})

describe('the time to convert', () => {
  const EACH = 'Each day counts by itself, and everyone gets 1 day to convert.'
  const ONCE = 'The funnel counts a person once over all the dates.'

  it('fits the dates until somebody picks one, and is said under the settings', async () => {
    await open(OVER_TIME)
    expect(await screen.findByText(`${EACH} ${ONCE}`)).toBeTruthy()
    await press('Conversion window Auto (1 day)')
    const full = await screen.findByRole('button', { name: 'Full date range' })
    expect(full.getAttribute('aria-disabled')).toBe('true')
    await press('1 hour')
    expect(await drawn('1 hour')).toBeTruthy()
    expect(limitAsked()).toBe(3600n)
    expect(button('Conversion window 1 hour')).toBeTruthy()

    await pick('Conversion window 1 hour', 'Auto')
    expect(await drawn('1 day')).toBeTruthy()
    expect(limitAsked()).toBeUndefined()
    expect(button('Conversion window Auto (1 day)')).toBeTruthy()
  })

  it('is said anew when it changes, on a page that a browser has translated', async () => {
    await open(OVER_TIME)
    translatePage(await screen.findByText(`${EACH} ${ONCE}`))
    await pick('Conversion window Auto (1 day)', '1 hour')
    expect(await screen.findByText(`${EACH.replace('1 day', '1 hour')} ${ONCE}`)).toBeTruthy()
  })

  it('is said alone where a person can count more than once', async () => {
    await open(OVER_TIME, 'fp=attempt_id')
    expect(await screen.findByText(EACH)).toBeTruthy()
    expect(screen.queryByText(ONCE, { exact: false })).toBeNull()
  })

  it('can be too long for the dates, and then the page offers a shorter one', async () => {
    await open(OVER_TIME)
    await drawn('1 day')
    await pick('Conversion window Auto (1 day)', '30 days')
    expect(await screen.findByText('No day has had its 30 days yet')).toBeTruthy()
    await press('Give everyone 1 day')
    expect(await drawn('1 day')).toBeTruthy()
    expect(limitAsked()).toBe(DAY)
  })

  it('can be too long for the dates, and then the page offers more of them', async () => {
    await open(OVER_TIME, `fw=${WEEK}`)
    expect(await screen.findByText('No day has had its 7 days yet')).toBeTruthy()
    await press('Show the last 30 days')
    expect(await drawn('7 days')).toBeTruthy()
    expect(button('time Last 30 days')).toBeTruthy()
  })

  // Eight days into a month its length says a day, and on the 15th it would say seven.
  it('is that of the whole period while a month still grows, also behind a link', async () => {
    vi.setSystemTime(new Date('2026-12-09T12:00:00Z'))
    await open(OVER_TIME)
    await pick(/^time/, /^This month/)
    expect(await drawn('7 days')).toBeTruthy()
    expect(limitAsked()).toBe(WEEK)
    expect(button('Conversion window Auto (7 days)')).toBeTruthy()
    expect(inAddress('fw')).toBeNull()

    await press('Share')
    await press('Copy link')
    const share = rpc.create.mock.lastCall?.[0]
    expect(share.insight.spec.conversionWindow.seconds).toBe(WEEK)
    expect(validator.validate(CreateRequestSchema, create(CreateRequestSchema, share)).kind).toBe('valid')
    fireEvent.keyDown(screen.getByLabelText('Title'), { key: 'Escape' })

    await pick('view Over time', 'Conversion')
    await waitFor(() => expect(asked().spec?.includePoints).toBe(false))
    expect(limitAsked()).toBeUndefined()
  })
})

it('goes to a dashboard under a name of its own, with a limit that fits the dates there', async () => {
  await open(OVER_TIME)
  await drawn('1 day')
  await press('Add to dashboard')
  await clickFound(screen.findByRole('option', { name: 'Growth' }))
  const [tile] = rpc.addTiles.mock.lastCall?.[0].tiles ?? []
  expect(tile.displayName).toBe('Funnel · app_open, purchase · Over time')
  expect(tile.content.value.spec).toMatchObject({ includePoints: true })
  expect(tile.content.value.spec.conversionWindow).toBeUndefined()
})

describe('the previous period', () => {
  it('gets the time to convert of this one, whatever its own dates come to', async () => {
    // Up to now they are thirteen days and a half.
    const [from, to] = [new Date('2026-12-17T00:00:00Z'), new Date('2026-12-30T23:59:59.999Z')]
    await open(OVER_TIME, `tf=${from.getTime()}`, `tt=${to.getTime()}`)
    await drawn('7 days')
    expect(limitAsked()).toBeUndefined()
    await pick('compare Off', 'Previous period')
    expect(await screen.findByText('Dashed line is the previous period', { exact: false })).toBeTruthy()
    expect(rpc.query).toHaveBeenCalledTimes(2)
    expect(limitAsked()).toBe(WEEK)
    expect(tsToDate(asked().timeRange?.to)).toEqual(from)
    expect(screen.getByText('before')).toBeTruthy()
    expect(inAddress('compare')).toBe('prior')
  })

  // As after a history was brought in, until the server lists its names.
  it('shows that an event was in before', async () => {
    rpc.getFilterSchema.mockResolvedValue(sent('app_open'))
    rpc.query.mockImplementationOnce(async (request: QueryRequest) => {
      const answer = answerByDay(request)
      for (const { steps, points } of answer.result.case === 'funnel' ? answer.result.value.series : []) {
        steps[1].total = 0
        for (const point of points) point.convertedCount = 0n
      }
      return answer
    })
    await open(OVER_TIME, 'compare=prior')
    expect(await screen.findByText('Dashed line is the previous period', { exact: false })).toBeTruthy()
    expect(screen.queryByText(sentence('No purchase events yet'))).toBeNull()
  })

  it('is one line, so it needs a funnel without a breakdown', async () => {
    await open(OVER_TIME, 'compare=prior', param('bd', ['$country']))
    expect(await screen.findByRole('checkbox', { name: /Germany/ })).toBeTruthy()
    expect(rpc.query).toHaveBeenCalledOnce()
    await press('compare Off')
    expect((await screen.findByRole('button', { name: 'Previous period' })).getAttribute('aria-disabled')).toBe('true')
  })
})

it('takes a trend line and targets, and has nothing to average or add up, nor a usual range', async () => {
  await open(OVER_TIME)
  await drawn('1 day')
  await press('analysis None')
  const menu = await screen.findByRole('dialog', { name: 'Analysis' })
  expect(within(menu).queryByRole('button', { name: 'Running total' })).toBeNull()
  expect(within(menu).queryByRole('checkbox', { name: 'Usual range' })).toBeNull()
  // The last seven days have six that are final.
  expect(within(menu).getByText('Needs 14 final days')).toBeTruthy()
  await press('Add target line')
  fireEvent.change(within(menu).getByLabelText('Target in %'), { target: { value: '25' } })
  expect(document.querySelector('.goal-lines')?.textContent).toBe('25%')
  fireEvent.keyDown(menu, { key: 'Escape' })
  expect(button('analysis Target lines')).toBeTruthy()

  await pick(/^time/, /^Last 30 days/)
  await pick('Conversion window Auto (7 days)', '1 day')
  await drawn('1 day')
  await press('analysis Target lines')
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Trend line' }))
  expect(screen.getByText('no clear trend')).toBeTruthy()
})

// Goes from a day on the chart to its funnel, the first day being 0.
const showFunnelOf = async (container: HTMLElement, day: number, of: number) => {
  const chart = container.querySelector<HTMLElement>('.flow-root')
  if (!chart) throw new Error('no chart')
  const { left, width } = plotBox(chart)
  const at = { clientX: left + (width * day) / (of - 1) }
  const plot = plotOf(chart)
  fireEvent.pointerDown(plot, { pointerType: 'mouse' })
  fireEvent.mouseDown(plot, at)
  fireEvent.mouseUp(plot, at)
  await act(async () => fireEvent.click(plot, at))
  await press("This day's funnel")
  await waitFor(() => expect(asked().spec?.includePoints).toBe(false))
}

it('leads from a day to its funnel, with the time that the line gave everyone', async () => {
  const { container } = await open(OVER_TIME)
  await drawn('1 day')
  await showFunnelOf(container, 1, 8)
  expect(limitAsked()).toBe(DAY)
  expect(tsToDate(asked().timeRange?.from)).toEqual(new Date('2026-12-24T00:00:00Z'))
  expect(tsToDate(asked().timeRange?.to)).toEqual(new Date('2026-12-24T23:59:59.999Z'))
  expect(button('view Conversion')).toBeTruthy()
})

// Its point counts only who started from noon on.
it('starts the funnel of a day where a link starts the line within it', async () => {
  const noon = new Date('2026-12-23T12:00:00Z')
  const { container } = await open(OVER_TIME, 'xf=1', `tf=${noon.getTime()}`, `tt=${Date.UTC(2026, 11, 27)}`)
  await drawn('1 day')
  await showFunnelOf(container, 0, 4)
  expect(tsToDate(asked().timeRange?.from)).toEqual(noon)
  expect(tsToDate(asked().timeRange?.to)).toEqual(new Date('2026-12-23T23:59:59.999Z'))
  expect(inAddress('xf')).toBe('1')

  // Other dates start with a whole day again.
  await pick(/^time/, /^Last 24 hours/)
  await waitFor(() => expect(tsToDate(asked().timeRange?.from)).toEqual(new Date('2026-12-29T00:00:00Z')))
  expect(inAddress('xf')).toBeNull()
})

it('downloads who started and who finished on each day', async () => {
  await open(OVER_TIME, param('bd', ['$country']))
  await screen.findByRole('checkbox', { name: /Germany/ })
  await press('Download CSV')
  const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string]
  expect(name).toBe('pug-insights-funnel-over-time.csv')
  const rows = (await blob.text()).replace(/^\uFEFF/, '').split('\r\n')
  expect(rows).toHaveLength(18)
  expect([rows[0], rows[1], rows[8], rows[9]]).toEqual([
    'Date,$country,Started,Completed,Conversion (%),Final',
    '2026-12-23,DE,300,90,30,Yes',
    '2026-12-30,DE,300,60,20,No',
    '2026-12-23,IN,300,90,30,Yes',
  ])
})

it('goes from the later step that splits it, and so does its file', async () => {
  const steps = ['app_open', 'cart', 'purchase'].map(kind => ({ kind, filters: [] }))
  await open(OVER_TIME, param('ef', steps), param('bd', ['$country']), 'bs=2')
  expect(await screen.findByText(sentence(/^Each line counts only those who got to cart/))).toBeTruthy()
  expect(asked().spec).toMatchObject({ includePoints: true, breakdownStep: 2 })
  await press('Download CSV')
  const [blob] = downloadBlob.mock.calls[0] as [Blob, string]
  expect(await blob.text()).toContain('Date,$country,Got to cart,Completed,Conversion (%),Final\r\n')
})

it('asks for a newer server where this one sends the funnel alone', async () => {
  rpc.query.mockImplementation(async (request: QueryRequest) => {
    const plain = { ...request, spec: request.spec && { ...request.spec, includePoints: false } }
    return answerByDay(plain)
  })
  await open(OVER_TIME, 'compare=prior')
  expect(await screen.findByText("This server doesn't support this kind of chart yet")).toBeTruthy()
  expect([button('Share'), button('Add to dashboard'), button('Download CSV')]).toEqual([null, null, null])
  expect(rpc.query).toHaveBeenCalledOnce()
})

it('goes by the week too', async () => {
  await open(OVER_TIME, `gr=${Granularity.WEEK}`)
  const text = 'Each week counts by itself, and everyone gets 7 days to convert.'
  await pick(/^time/, /^Last 30 days/)
  expect(await screen.findByText(text, { exact: false })).toBeTruthy()
  expect(asked().granularity).toBe(Granularity.WEEK)
})
