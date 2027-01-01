import { create, fromJsonString, toJson } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { PerEntry } from '@/lib/page-entry'
import { questionLink } from '@/test/question-link'
import { inZoneAsync } from '@/test/timezone'
import cases from './open/link-cases.json'
import { openLink } from './open/question'

const rpc = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn(), list: vi.fn(), addTiles: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom(rpc), dashboardsRPCAtom: atom(rpc) }
})
// Ahead of UTC by a half hour too, so that no day or week of the project's starts with one of UTC's.
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('Asia/Kolkata'),
  }
})

const Insights = (await import('./index.page')).default

const { DAY, WEEK } = Granularity
const SINCE_OCTOBER = {
  from: timestampFromDate(new Date('2026-10-01T00:00:00Z')),
  to: timestampFromDate(new Date('2026-12-30T01:30:00Z')),
}

const caseOf = (name: string) => {
  const found = cases.find(each => each.name === name)
  if (!found) throw new Error(`no example ${name}`)
  return found
}
const searchOf = (hash: string) => {
  const { search, refusal } = openLink(hash)
  if (!search) throw new Error(`refused: ${refusal}`)
  return search
}

// With a store of its own, or a second load would find the page as it was left.
const load = async () => {
  rpc.query.mockClear()
  await act(async () => {
    render(
      <Provider store={createStore()}>
        <Insights />
      </Provider>,
      { wrapper: PerEntry },
    )
  })
  await waitFor(() => expect(rpc.query).toHaveBeenCalled())
  return rpc.query.mock.lastCall?.[0] as QueryRequest
}
const open = (search: string) => {
  window.history.replaceState(null, '', `/insights?${search}`)
  return load()
}
const openExample = (name: string) => open(searchOf(`#q=${caseOf(name).q}`))
const pick = async (chip: string, option: string) => {
  rpc.query.mockClear()
  fireEvent.click(screen.getByText(chip))
  await act(async () => fireEvent.click(await screen.findByText(option)))
  await waitFor(() => expect(rpc.query).toHaveBeenCalled())
  return rpc.query.mock.lastCall?.[0] as QueryRequest
}
const startOf = ({ timeRange }: QueryRequest) => timeRange?.from && timestampDate(timeRange.from).toISOString()
const address = () => new URLSearchParams(window.location.search)

// What Insights writes out where a question leaves it to the server.
const IMPLIED: Record<string, unknown> = {
  aggregation: 'AGGREGATION_TYPE_TOTAL',
  breakdownLimit: 10,
  filterGroupsOperator: 'LOGICAL_OPERATOR_AND',
  groupBy: 'GROUP_BY_SESSION',
  limit: 10,
  metric: 'AGGREGATION_TYPE_TOTAL',
  nodeKind: 'NODE_KIND_EVENT_KIND',
  operator: 'LOGICAL_OPERATOR_AND',
  retentionJoin: 'RETENTION_JOIN_FIRST_IN_RANGE',
  retentionMeasure: 'RETENTION_MEASURE_CAME_BACK',
}
const isEmpty = (value: unknown) => typeof value === 'object' && value !== null && Object.keys(value).length === 0
// The page draws formulas itself, so it asks for their events alone.
const DRAWN_HERE = ['formulas', 'hidden']
const asks = (spec: InsightQuerySpec | undefined) =>
  JSON.parse(JSON.stringify(spec && toJson(InsightQuerySpecSchema, spec)), (field, value) =>
    !value || isEmpty(value) || value === IMPLIED[field] || DRAWN_HERE.includes(field) ? undefined : value,
  )

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-30T01:30:00Z'))
  rpc.getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  rpc.query.mockReset().mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: {} } }))
  rpc.list.mockReset().mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  rpc.addTiles.mockReset().mockResolvedValue({ tiles: [] })
})
afterEach(() => void vi.useRealTimers())

describe('Insights, opened by a link', () => {
  it.each(cases)('asks what the link asks, and does so again after a reload: $name', async ({ question, q }) => {
    const asked = fromJsonString(QueryRequestSchema, JSON.stringify(question))

    const sent = await open(searchOf(`#q=${q}`))
    expect(asks(sent.spec)).toEqual(asks(asked.spec))
    expect(sent.timeRange).toEqual(asked.timeRange)
    if ([InsightType.TRENDS, InsightType.RETENTION].includes(sent.spec?.insightType ?? 0)) {
      expect(sent.granularity).toBe(asked.granularity)
    }

    // Hours later, at the address and with the state that the browser has kept.
    cleanup()
    vi.setSystemTime(new Date('2026-12-30T06:00:00Z'))
    expect(await load()).toEqual(sent)
  })

  it('has the formula of the link, and draws it alone', async () => {
    await openExample('a formula by channel')
    expect(address().get('fm')).toContain('B / A * 100')
    expect(JSON.parse(address().get('ef') ?? '').map(({ hidden }: { hidden?: boolean }) => hidden)).toEqual([
      true,
      true,
    ])
  })

  it('starts with a whole day where its address asks for nothing else', async () => {
    const search = new URLSearchParams(searchOf(`#q=${caseOf('a trend from midnight UTC').q}`))
    search.delete('xf')
    expect(startOf(await open(search.toString()))).toBe('2026-11-30T18:30:00.000Z')
  })

  it('starts where the link does until somebody picks other dates', async () => {
    expect(startOf(await openExample('a trend from midnight UTC'))).toBe('2026-12-01T00:00:00.000Z')
    expect(address().get('xf')).toBe('1')

    // From here on, a whole day of the project's.
    expect(startOf(await pick('time', 'Last 7 days'))).toMatch(/T18:30:00\.000Z$/)
    expect(address().has('xf')).toBe(false)
  })

  // The browser is in UTC here, and the project ahead of it.
  it('starts with a whole day once only the last day is another', async () => {
    await inZoneAsync('UTC', async () => {
      await openExample('a trend from midnight UTC')
      rpc.query.mockClear()
      fireEvent.click(screen.getByText('time'))
      fireEvent.click(screen.getByRole('button', { name: 'Dec 30' }))
      fireEvent.click(screen.getByRole('button', { name: /December 20th/ }))
      await waitFor(() => expect(rpc.query).toHaveBeenCalled())
      expect(startOf(rpc.query.mock.lastCall?.[0])).toBe('2026-11-30T18:30:00.000Z')
      expect(address().has('xf')).toBe(false)
    })
  })

  it('starts with a whole day once its own dates are picked by their name', async () => {
    await inZoneAsync('UTC', async () => {
      const spec = { insightType: InsightType.TRENDS, events: [{ event: { kind: 'signup' } }] }
      const november = {
        from: timestampFromDate(new Date('2026-11-01T00:00:00Z')),
        to: timestampFromDate(new Date('2026-11-30T23:59:59.999Z')),
      }
      await open(searchOf(questionLink({ spec, timeRange: november, granularity: DAY })))
      const sent = await pick('time', 'Last month')
      expect(startOf(sent)).toBe('2026-10-31T18:30:00.000Z')
      expect(sent.timeRange?.to).toEqual(november.to)
      expect(address().has('xf')).toBe(false)
    })
  })

  it('starts where the link does until somebody picks other bars', async () => {
    await openExample('a trend from midnight UTC')

    // The Sunday before, as the project has it.
    expect(startOf(await pick('granularity', 'Week'))).toBe('2026-11-28T18:30:00.000Z')
    expect(address().has('xf')).toBe(false)
  })

  // The page turns these weeks into a day by itself.
  it('starts where the link does for a chart without bars', async () => {
    const spec = { insightType: InsightType.HOW_OFTEN, events: [{ event: { kind: 'purchase' } }] }
    const sent = await open(searchOf(questionLink({ spec, timeRange: SINCE_OCTOBER, granularity: WEEK })))
    expect([sent.granularity, startOf(sent)]).toEqual([DAY, '2026-10-01T00:00:00.000Z'])
  })

  it("keeps the values of the link's split, and its own number of any other", async () => {
    const search = new URLSearchParams(searchOf(`#q=${caseOf('a sum by category, by the week from a Thursday').q}`))
    search.set('bd', '["category","$os"]')
    search.set('bl', '4')
    expect((await open(search.toString())).spec?.breakdownLimit).toBe(4)

    rpc.query.mockClear()
    fireEvent.click(screen.getByText('$os').parentElement?.nextElementSibling as Element)
    await waitFor(() => expect(rpc.query).toHaveBeenCalled())
    expect(rpc.query.mock.lastCall?.[0].spec).toMatchObject({
      breakdowns: [{ property: 'category' }],
      breakdownLimit: 25,
    })
    expect(address().has('bl')).toBe(false)
  })

  it('says how many values of a split it shows', async () => {
    const series = ['iOS', 'Android', 'Windows'].map(os => ({
      breakdown: { $os: os },
      steps: [
        { eventKind: 'signup', total: 20 },
        { eventKind: 'purchase', total: 5 },
      ],
    }))
    rpc.query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'funnel', value: { series } } }))
    const events = [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' } }]
    const spec = { insightType: InsightType.FUNNEL, events, breakdowns: [{ property: '$os' }], breakdownLimit: 3 }
    await open(searchOf(questionLink({ spec, timeRange: SINCE_OCTOBER, granularity: DAY })))
    expect(await screen.findByText('Showing top 3. Additional breakdown values may be hidden.')).toBeTruthy()
  })

  it('goes to a dashboard with as many values of a split', async () => {
    await openExample('a sum by category, by the week from a Thursday')
    fireEvent.click(await screen.findByRole('button', { name: 'Add to dashboard' }))
    await act(async () => fireEvent.click(await screen.findByRole('option', { name: 'Growth' })))
    expect(rpc.addTiles.mock.calls[0]?.[0].tiles).toMatchObject([
      { content: { value: { spec: { breakdowns: [{ property: 'category' }], breakdownLimit: 10 } } } },
    ])
  })
})
