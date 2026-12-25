import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    insightsRPCAtom: atom({ query, getFilterSchema, getPropertyValues: async () => ({ values: [] }) }),
    annotationsRPCAtom: atom({ list: async () => ({ annotations: [] }) }),
    dashboardsRPCAtom: atom({ list: async () => ({ dashboards: [] }) }),
  }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.ADMIN }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default

const NOW = new Date('2026-12-16T13:00:00Z')
const day = (ago: number) => new Date(NOW.getTime() - ago * 86_400_000)
const time = (ago: number) => timestampFromDate(day(ago))
const points = (...values: number[]) => values.map((value, i) => ({ time: time(values.length - i), value }))

type Result = MessageInitShape<typeof QueryResponseSchema>['result']
const ANSWERS: Partial<Record<InsightType, Result>> = {
  [InsightType.TRENDS]: {
    case: 'trends',
    value: {
      series: [
        { eventIndex: 0, eventKind: 'visit', points: points(10, 30) },
        { eventIndex: 1, eventKind: 'signup', points: points(1, 9) },
      ],
    },
  },
  [InsightType.FUNNEL]: {
    case: 'funnel',
    value: {
      series: ['Chrome', 'Safari'].map(browser => ({
        breakdown: { $browser: browser },
        steps: [
          { eventKind: 'visit', total: 40 },
          { eventKind: 'signup', total: 9 },
        ],
      })),
    },
  },
  [InsightType.RETENTION]: {
    case: 'retention',
    value: {
      series: [
        {
          cohorts: [
            { cohort: '', cohortSize: 20, points: points(1, 0.5) },
            { cohort: '2026-12-15', cohortSize: 9, points: points(1) },
          ],
        },
      ],
    },
  },
  [InsightType.TOP_K]: {
    case: 'topK',
    value: {
      rows: [
        { dimensionValue: 'visit', value: 40 },
        { dimensionValue: '', value: 9 },
        { isOthers: true, value: 3 },
      ],
    },
  },
  [InsightType.USER_FLOW]: {
    case: 'userFlow',
    value: {
      nodes: [
        { id: '0:visit', label: 'visit', depth: 0 },
        { id: '1:signup', label: 'signup', depth: 1 },
        { id: '1:others', isOthers: true, depth: 1 },
      ],
      links: [
        { source: '0:visit', target: '1:signup', value: 9n },
        { source: '0:visit', target: '1:others', value: 3n },
      ],
    },
  },
}

// The letters of the events.
const LETTERS = ['A', 'B']
// What files in src/components and src/lib say here, which nobody has marked yet.
const SHARE = 'Share'
const COOKIELESS = ['Cookieless excluded', 'Visitors who declined cookies are excluded from user counts']

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const rows = (aggregation = AggregationType.TOTAL) =>
  ['visit', 'signup'].map(kind => ({ kind, filters: [], aggregation }))
const DAYS = `gr=${Granularity.DAY}&tf=${day(3).getTime()}&tt=${NOW.getTime()}`

const open = async (...search: string[]) => {
  window.history.replaceState(null, '', `/insights?${[DAYS, ...search].join('&')}`)
  render(
    <Provider store={createStore()}>
      <TooltipProvider>
        <Insights />
      </TooltipProvider>
    </Provider>,
  )
  await act(async () => {})
}
const answered = async (times = 1) => {
  await waitFor(() => expect(query).toHaveBeenCalledTimes(times))
  await act(async () => {})
}
const press = (name: string) =>
  act(async () => fireEvent.click(screen.getAllByRole('button', { name: new RegExp(wide(name)) })[0]))
const unmarked = () => unmarkedTexts().sort()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  speakTestLanguage()
  const events = ['visit', 'signup'].map((name, index) => ({ name, count: BigInt(9 - index) }))
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, { events }))
  query
    .mockReset()
    .mockImplementation(async ({ spec }: QueryRequest) =>
      create(QueryResponseSchema, { result: spec && ANSWERS[spec.insightType] }),
    )
})
afterEach(() => vi.useRealTimers())

it('marks the text of an empty page', async () => {
  await open()
  expect(unmarked()).toEqual([])
})

it.each([
  ['trends', InsightType.TRENDS, [...LETTERS, SHARE]],
  ['funnel', InsightType.FUNNEL, [...LETTERS, ...COOKIELESS, SHARE]],
  ['retention', InsightType.RETENTION, [...LETTERS, ...COOKIELESS, SHARE]],
  ['top-k', InsightType.TOP_K, ['(not set)', SHARE]],
  ['map', InsightType.MAP, []],
])('marks the text of a %s insight', async (_, type, others) => {
  await open(`it=${type}`, param('ef', rows()), param('bd', ['$browser']))
  await answered()
  expect(unmarked()).toEqual([...others].sort())
})

it('marks the text of a user flow', async () => {
  const flow = {
    nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
    nodeProperty: '',
    groupBy: UserFlowQuery_GroupBy.SESSION,
    scope: { kind: 'visit', filters: [] },
    maxHops: 3,
  }
  await open(`it=${InsightType.USER_FLOW}`, param('uf', flow))
  await answered()
  // The drawing names its events, and can't say that a customer's name isn't to be translated.
  expect(unmarked()).toEqual([...COOKIELESS, SHARE, 'signup', 'visit'].sort())
})

it('marks the text of a formula, and of one that does not parse', async () => {
  await open(param('ef', rows()), param('fm', [{ expression: 'B / A' }, { expression: 'B /' }]))
  await answered()
  expect(unmarked()).toEqual([...LETTERS, 'B / A', SHARE])
})

it('marks the text of an answer with nothing in it, and of one that fails', async () => {
  query.mockResolvedValue(create(QueryResponseSchema, {}))
  await open(param('ef', rows()))
  await answered()
  expect(unmarked()).toEqual(LETTERS)
  cleanup()

  vi.spyOn(console, 'error').mockImplementation(() => {})
  query.mockReset().mockRejectedValue(new ConnectError('down', Code.Unavailable))
  await open(param('ef', rows()))
  await answered()
  // The error's own words, which are the server's.
  expect(unmarked()).toEqual(['[unavailable] down', ...LETTERS].sort())
})

it.each([
  ['trends', InsightType.TRENDS, ['insight', 'granularity', 'view', 'analysis', 'measure', 'Add to dashboard']],
  ['top-k', InsightType.TOP_K, ['rank', 'limit', 'measure']],
])('marks the text of the menus of a %s insight', async (_, type, menus) => {
  await open(`it=${type}`, param('ef', rows()))
  await answered()
  const before = unmarked()
  for (const menu of menus) {
    const shown = document.body.textContent
    await press(`^${menu}`)
    expect(document.body.textContent).not.toBe(shown)
    expect(unmarked()).toEqual(before)
    await press(`^${menu}`)
  }
})
