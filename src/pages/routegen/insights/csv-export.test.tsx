import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  QueryResponseSchema,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { trendsCsv } from './csv-export'

const { query, getFilterSchema, downloadBlob } = vi.hoisted(() => ({
  query: vi.fn(),
  getFilterSchema: vi.fn(),
  downloadBlob: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query, getFilterSchema }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('Asia/Kolkata'),
  }
})

vi.mock('@/lib/capture-chart', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/capture-chart')>()),
  downloadBlob,
}))

const Insights = (await import('./index.page')).default

const day = (d: number) => new Date(`2026-12-0${d}T00:00:00+05:30`)
const point = (d: number, value: number) => ({ time: timestampFromDate(day(d)), value })
const button = () => screen.queryByRole('button', { name: 'Download CSV' })

const PURCHASE = { kind: 'purchase', filters: [], aggregation: AggregationType.AVG, aggregationProperty: 'value' }

const open = (insightType: InsightType, to = day(8), events: object[] = [PURCHASE]) => {
  const params = new URLSearchParams({
    ef: JSON.stringify(events),
    bd: JSON.stringify(['plan']),
    it: String(insightType),
    gr: String(Granularity.DAY),
    tf: String(day(5).getTime()),
    tt: String(to.getTime()),
  })
  window.history.replaceState(null, '', `/insights?${params}`)
  render(<Insights />)
}

const readDownload = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }))
  expect(downloadBlob).toHaveBeenCalledOnce()
  const [blob, filename] = downloadBlob.mock.calls[0] as [Blob, string]
  expect(filename).toBe(name)
  expect(blob.type).toBe('text/csv;charset=utf-8')
  return (await blob.text()).replace(/^\uFEFF/, '')
}

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  query.mockReset()
  downloadBlob.mockReset()
})

it('exports the Trends table with the project dates, split labels, and distinct zeros and missing values', async () => {
  query.mockResolvedValueOnce(
    create(QueryResponseSchema, {
      result: {
        case: 'trends',
        value: {
          series: [
            { eventKind: 'purchase', breakdown: { plan: '=Demo, "trial"\nQ4' }, points: [point(5, 12.5), point(7, 0)] },
            { eventKind: 'purchase', breakdown: { plan: 'Paid' }, points: [point(6, 2)] },
          ],
        },
      },
    }),
  )
  query.mockImplementation(() => new Promise(() => {}))
  open(InsightType.TRENDS)
  expect(button()).toBeNull()
  await screen.findByRole('button', { name: 'Download CSV' })
  fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
  fireEvent.click(screen.getByRole('button', { name: 'Table' }))
  expect(
    screen
      .getAllByRole('row')
      .slice(1)
      .map(row => [...row.querySelectorAll('td')].slice(1).map(cell => cell.textContent)),
  ).toEqual([
    ['12.50', '–'],
    ['–', '2'],
    ['0', '–'],
  ])
  const csv = await readDownload('pug-insights-trends.csv')
  expect(csv).toBe(`Date,"'=Demo, ""trial""\nQ4",Paid\r\n2026-12-05,12.5,\r\n2026-12-06,,2\r\n2026-12-07,0,\r\n`)
  expect(query).toHaveBeenCalledOnce()

  fireEvent.click(screen.getByText('Bots hidden'))
  expect(button()).toBeNull()
})

it('exports every retention split with a zero for finished buckets and a blank for unfinished ones', async () => {
  query.mockResolvedValueOnce(
    create(QueryResponseSchema, {
      result: {
        case: 'retention',
        value: {
          series: [
            {
              breakdown: { plan: 'Trial' },
              cohorts: [{ cohort: day(5).toISOString(), cohortSize: 80, points: [point(5, 100)] }],
            },
            {
              breakdown: { plan: 'Paid' },
              cohorts: [{ cohort: day(6).toISOString(), cohortSize: 25, points: [point(6, 100)] }],
            },
          ],
        },
      },
    }),
  )
  open(InsightType.RETENTION, new Date('2026-12-07T12:00:00+05:30'))
  const csv = await readDownload('pug-insights-retention.csv')
  expect(csv).toBe(
    'Cohort,Total profiles,plan,Start (%),Period 1 (%),Period 2 (%)\r\n2026-12-05,80,Trial,100,0,\r\n2026-12-06,25,Paid,100,,\r\n',
  )
  expect(query).toHaveBeenCalledOnce()
})

it.each([
  ['a sum per person', AggregationType.SUM, 'Start,Period 1,Period 2'],
  ['a share of people', AggregationType.UNIQUE_USERS, 'Start (%),Period 1 (%),Period 2 (%)'],
])('exports %s with a blank for what is not over yet', async (_, aggregation, heads) => {
  const cohorts = [
    { cohort: day(5).toISOString(), cohortSize: 80, values: [10, 0, 31.25] },
    { cohort: day(6).toISOString(), cohortSize: 25, values: [20.5, 20] },
  ]
  const value = { overall: {}, series: [{ breakdown: { plan: 'Trial' }, cohorts }] }
  query.mockResolvedValueOnce(create(QueryResponseSchema, { result: { case: 'retention', value } }))
  const added = { ...PURCHASE, aggregation, retentionMeasure: RetentionMeasure.PER_PERSON }
  open(InsightType.RETENTION, day(8), [{ kind: 'signup', filters: [] }, added])
  expect(await readDownload('pug-insights-retention.csv')).toBe(
    `Cohort,Total profiles,plan,${heads}\r\n2026-12-05,80,Trial,10,0,31.25\r\n2026-12-06,25,Trial,20.5,20,\r\n`,
  )
})

it('keeps both offsets when a local hour repeats', async () => {
  const csv = trendsCsv(
    [
      { date: new Date('2026-11-01T05:00:00Z'), values: [1] },
      { date: new Date('2026-11-01T06:00:00Z'), values: [2] },
    ],
    ['purchase'],
    Granularity.HOUR,
    'America/New_York',
  )
  expect((await csv.text()).replace(/^\uFEFF/, '')).toBe(
    'Date,purchase\r\n2026-11-01T01:00:00.000-04:00,1\r\n2026-11-01T01:00:00.000-05:00,2\r\n',
  )
})
