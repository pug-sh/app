import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { InsightType, type QueryRequest, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { showEverything } from '@/test/on-screen'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import type { OverviewMode } from './url-state'

const { getFilterSchema, query } = vi.hoisted(() => ({ getFilterSchema: vi.fn(), query: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({ listApiKeys: async () => ({ apiKeys: [] }) }),
    insightsRPCAtom: atom({ getFilterSchema, query }),
    annotationsRPCAtom: atom({ list: async () => ({ annotations: [] }) }),
  }
})
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))
// Dashboards draws the charts, and its folder marks its own text.
vi.mock('../dashboards/insight-tile-view', () => ({ InsightTileView: () => null }))

// The switch for a chart's notes, which Insights' folder marks.
const NOTES = ['notes', 'On']
// What a small chart tells a screen reader, in the vendored charts.
const SPARKLINE = '25 points, from 0 to 44'
// Names of property values, from src/lib, and the charts' short dates.
const CRAWLERS = [
  'AI answers',
  'Search',
  'AI training',
  'SEO tools',
  ': AI answers',
  expect.stringMatching(/^\w{3}\s\d+,\s\d\d:\d\d$/),
  'Failed IP check',
]

const Overview = (await import('./index.page')).default
const { overviewModeAtom } = await import('./overview.atoms')
await Promise.all([import('./traffic-analytics-mode'), import('./analytics-mode'), import('./setup-mode')])

const time = timestampFromDate(new Date('2026-12-16T13:00:00Z'))
const VALUES: Record<string, string> = {
  $bot_reason: 'GPTBot',
  $crawler_company: 'OpenAI',
  $crawler_category: 'training',
  $crawler_verified: 'failed',
  $status_code: '404',
  $referrerDomain: 'chatgpt.com',
}
const answer = async ({ spec }: QueryRequest) => {
  if (spec?.insightType === InsightType.SEGMENTATION)
    return create(QueryResponseSchema, { result: { case: 'segmentation', value: { total: 44 } } })
  if (spec?.insightType === InsightType.TOP_K) {
    const rows = [{ dimensionValue: 'value-1', value: 18 }]
    return create(QueryResponseSchema, { result: { case: 'topK', value: { rows } } })
  }
  const breakdown = Object.fromEntries(
    spec?.breakdowns.map(({ property }) => [property, VALUES[property] ?? 'v']) ?? [],
  )
  const series = [{ eventKind: 'page_view', breakdown, points: [{ time, value: 44 }] }]
  return create(QueryResponseSchema, { result: { case: 'trends', value: { series } } })
}

const open = async (kinds: string[], landed: string, mode: OverviewMode = 'traffic') => {
  const events = kinds.map((name, index) => ({ name, count: BigInt(9 - index) }))
  getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, { events }))
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName: 'Test' }))
  store.set(overviewModeAtom, mode)
  render(
    <Provider store={store}>
      <TooltipProvider>
        <Overview />
      </TooltipProvider>
    </Provider>,
  )
  await screen.findAllByText(wide(landed))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-16T13:05:00Z'))
  showEverything()
  speakTestLanguage()
  query.mockReset().mockImplementation(answer)
  window.history.replaceState(null, '', '/')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('marks the text of traffic analytics', async () => {
  await open(['page_view', 'crawler_request'], 'Who reads your site')
  await screen.findByText('GPTBot')
  expect(unmarkedTexts()).toEqual([...NOTES, SPARKLINE, ...CRAWLERS])
})

it('marks the text of an app with no crawlers', async () => {
  await open(['screen_view'], 'Screen views')
  await screen.findAllByLabelText(SPARKLINE)
  expect(unmarkedTexts()).toEqual([...NOTES, SPARKLINE])
})

it('marks the text of product analytics', async () => {
  await open(['page_view', 'signup', 'purchase'], 'New signups', 'product')
  await screen.findByText(wide('No location data in this period'))
  expect(unmarkedTexts()).toEqual(NOTES)
})

it('marks the text of the setup screen, whichever SDK is picked', async () => {
  await open([], 'Install the SDK')
  expect(unmarkedTexts()).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: wide('Script') }))
  expect(unmarkedTexts()).toEqual([])

  // The name in the link to its docs: our analytics records only a clicked element's own text.
  fireEvent.click(screen.getByRole('button', { name: 'Go' }))
  expect(unmarkedTexts()).toEqual(['Go'])
})
