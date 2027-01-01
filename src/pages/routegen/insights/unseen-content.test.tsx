import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  AggregationType,
  FunnelResultSchema,
  Granularity,
  HowOftenResultSchema,
  InsightQuerySpecSchema,
  InsightType,
  NewAndLostResultSchema,
  RetentionSeriesSchema,
  UserFlowNode_Role,
  UserFlowQuerySchema,
  UserFlowResultSchema,
  WeekdayHourResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { eventNamer } from '@/lib/saved-events'
import { answerWith, periodFrom } from '@/test/new-and-lost-answers'
import { TRACKED, TRACKED_KIND } from '@/test/saved-events'
import { sentence } from '@/test/sentence'
import { InsightsContent } from './content'
import { buildSankeyData } from './user-flow'

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})

type Props = ComponentProps<typeof InsightsContent>

const at = (day: number) => new Date(Date.UTC(2026, 0, day))
const daily = (...values: number[]) => values.map((value, day) => ({ date: at(day + 1), values: [value] }))
const asked = (spec: MessageInitShape<typeof InsightQuerySpecSchema>) => create(InsightQuerySpecSchema, spec)
const about = (...kinds: string[]) => kinds.map(kind => ({ event: { kind } }))

const base: Props = {
  error: null,
  retry: () => {},
  unknownResultCase: false,
  resultCase: 'trends',
  resultSeriesCount: 0,
  isRetention: false,
  isTrends: true,
  isUserFlow: false,
  hasIncompleteNumericAggregation: false,
  chartData: [],
  points: [],
  seriesNames: [],
  seriesColors: [],
  seriesAggregations: [],
  viewMode: 'line',
  granularity: Granularity.DAY,
  breakdowns: [],
  breakdownResponseLimit: 100,
  retentionSeriesList: [],
  retentionLabels: [],
  retentionCohorts: [],
  funnelSeriesData: [],
  hideLegend: true,
  unseen: ['wishlist_added'],
}

// The event that isn't in has a line of zeros, as in the server's answer.
const days = daily(3, 5, 4).map(({ date, values }) => ({ date, values: [...values, 0] }))
const purchases = {
  resultSeriesCount: 2,
  chartData: days,
  points: days,
  seriesNames: ['purchase', 'wishlist_added'],
  seriesColors: ['#4c8dff', '#e0803a'].map(line => ({ line, fill: `${line}1a`, dot: line })),
  seriesAggregations: [AggregationType.TOTAL, AggregationType.TOTAL],
}

const NONE_YET = 'No wishlist_added events yet'
const FILLS = 'This chart fills by itself once they come in'
const draw = (props: Partial<Props>) => render(<InsightsContent {...base} {...props} />).container

const NOT_TRENDS = { isTrends: false }
const FUNNEL = { ...NOT_TRENDS, resultCase: 'funnel', resultSeriesCount: 1 }
const steps = (first: string, second: string, ...counts: number[]) => ({
  ...FUNNEL,
  resultSpec: asked({ insightType: InsightType.FUNNEL, events: about(first, second) }),
  funnelSeriesData: [
    {
      label: 'All',
      breakdown: {},
      color: '#4c8dff',
      steps: [first, second].map((name, i) => ({ name, count: counts[i] })),
    },
  ],
})
const RETENTION = { ...NOT_TRENDS, isRetention: true, resultCase: 'retention' }
const cameBack = (first: string, second: string, ...sizes: number[]) => {
  const { cohorts } = create(RetentionSeriesSchema, {
    cohorts: sizes.map((cohortSize, i) => ({ cohort: at(i + 1).toISOString(), cohortSize })),
  })
  return {
    ...RETENTION,
    resultSeriesCount: sizes.length > 0 ? 1 : 0,
    resultSpec: asked({ insightType: InsightType.RETENTION, events: about(first, second) }),
    retentionSeriesList: sizes.length > 0 ? [create(RetentionSeriesSchema, { cohorts })] : [],
    retentionCohorts: cohorts,
    retentionLabels: ['All'],
  }
}

// What people did between the two events, of whom nobody got to the second.
const between = (first: string, second: string, total: bigint) => {
  const userFlow = create(UserFlowQuerySchema, { after: { kind: first }, before: { kind: second }, didNotArrive: true })
  const nodes = [
    { id: '0', label: first, value: total, role: UserFlowNode_Role.PICKED },
    { id: '1', label: 'faq_opened', depth: 1, value: total, ended: total },
  ]
  const links = [{ source: '0', target: '1', value: total }]
  const result = create(UserFlowResultSchema, { total, ...(total > 0n && { nodes, links }) })
  return {
    ...NOT_TRENDS,
    isUserFlow: true,
    resultCase: 'userFlow',
    resultSpec: asked({ insightType: InsightType.USER_FLOW, userFlow }),
    userFlow: buildSankeyData(result, userFlow),
  }
}

describe('a chart with nothing to draw', () => {
  it.each<[string, Partial<Props>]>([
    ['a line', {}],
    ['a pie', { viewMode: 'pie' }],
    ['a treemap', { viewMode: 'treemap' }],
    ['a sunburst', { viewMode: 'sunburst' }],
    ['a funnel', steps('wishlist_added', 'purchase', 0, 0)],
    [
      'a funnel that counts once per property',
      {
        ...steps('wishlist_added', 'purchase', 0, 0),
        funnelResult: create(FunnelResultSchema, { sameProperties: ['cartId'], stepEvents: [{}, { eventCount: 4n }] }),
      },
    ],
    ['a retention', cameBack('wishlist_added', 'purchase')],
    ['a ranking', { ...NOT_TRENDS, isTopK: true, resultCase: 'topK' }],
    ['a map', { ...NOT_TRENDS, isMap: true, resultCase: 'topK' }],
    [
      'a user flow',
      {
        ...NOT_TRENDS,
        isUserFlow: true,
        resultCase: 'userFlow',
        userFlow: buildSankeyData(create(UserFlowResultSchema, { total: 0n })),
      },
    ],
    ['the paths of an event', between('wishlist_added', 'purchase', 0n)],
    [
      'how often',
      {
        ...NOT_TRENDS,
        isHowOften: true,
        resultCase: 'howOften',
        howOften: create(HowOftenResultSchema, {}),
        resultSpec: asked({ insightType: InsightType.HOW_OFTEN, events: about('wishlist_added') }),
      },
    ],
    [
      'new and lost',
      {
        ...NOT_TRENDS,
        isNewAndLost: true,
        resultCase: 'newAndLost',
        newAndLost: create(NewAndLostResultSchema, answerWith(Granularity.WEEK, [periodFrom('2026-12-20', [0, 0, 0])])),
        resultSpec: asked({ insightType: InsightType.NEW_AND_LOST, events: about('wishlist_added') }),
      },
    ],
    [
      'the hours of a week',
      {
        ...NOT_TRENDS,
        isWeekdayHour: true,
        resultCase: 'weekdayHour',
        weekdayHour: create(WeekdayHourResultSchema, { hours: [{ weekday: 1, hour: 9, hourCount: 4 }] }),
        resultSpec: asked({ insightType: InsightType.WEEKDAY_HOUR, events: about('wishlist_added') }),
      },
    ],
  ])('names the event that has not come in: %s', (_, props) => {
    const container = draw({ ...props, movesOn: true })
    expect(container.textContent).toBe(`${NONE_YET}${FILLS}`)
    expect(screen.getByText('wishlist_added').getAttribute('translate')).toBe('no')
  })

  it('names all of them', () => {
    expect(draw({ unseen: ['wishlist_added', 'gift_opened'], movesOn: true }).textContent).toBe(
      `No events yet for wishlist_added, gift_opened${FILLS}`,
    )
  })

  it('makes no promise for a period that is over', () => {
    expect(draw({}).textContent).toBe(NONE_YET)
  })

  it('asks whether another event was meant, and puts it there where somebody can', () => {
    const onTakeAlike = vi.fn()
    draw({ unseen: ['wishlist_add'], alike: 'wishlist_added', onTakeAlike, movesOn: true })
    expect(screen.getByText(sentence('Did you mean wishlist_added?'))).toBeTruthy()
    expect(screen.queryByText(FILLS)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'wishlist_added' }))
    expect(onTakeAlike).toHaveBeenCalledTimes(1)
  })

  it('only asks, where nobody can change the chart', () => {
    draw({ unseen: ['wishlist_add'], alike: 'wishlist_added' })
    expect(screen.getByText(sentence('Did you mean wishlist_added?'))).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  // The later event isn't why: nobody did the first one, which does come in.
  it.each<[string, Partial<Props>, string]>([
    ['a funnel', steps('purchase', 'wishlist_added', 0, 0), 'No events recorded in this period'],
    ['a retention', cameBack('purchase', 'wishlist_added'), 'No events recorded in this period'],
    ['paths', between('purchase', 'wishlist_added', 0n), 'Nobody did the first event in this period'],
  ])('keeps its usual words where the event is not what %s begins with', (_, props, words) => {
    expect(draw({ ...props, movesOn: true }).textContent).toBe(words)
  })

  it.each<[string, Partial<Props>]>([
    ['its answer is on the way', { pending: true }],
    ['the answer is an earlier one', { stale: true }],
    ['it failed', { error: 'Something went wrong' }],
    ['it breaks a limit', { limitReason: 'Too many events' }],
  ])('says nothing of it while %s', (_, props) => {
    draw(props)
    expect(screen.queryByText(sentence(NONE_YET))).toBeNull()
  })
})

describe('a chart of a saved event', () => {
  const ofSaved = { unseen: [TRACKED_KIND], nameOf: eventNamer([TRACKED]) }
  const NOT_YET = "“Tracked an order” hasn't happened yet"

  it('says that none of its events has come in', () => {
    expect(draw({ ...ofSaved, movesOn: true }).textContent).toBe(
      `${NOT_YET}None of its events has come in. This chart fills by itself once one does.`,
    )
    expect(screen.getByText('Tracked an order').getAttribute('translate')).toBe('no')
  })

  it('makes no promise for a period that is over', () => {
    expect(draw(ofSaved).textContent).toBe(NOT_YET)
  })

  it('names it among the others that have not', () => {
    expect(draw({ ...ofSaved, unseen: ['wishlist_added', TRACKED_KIND] }).textContent).toBe(
      'No events yet for wishlist_added, Tracked an order',
    )
  })

  it('says so in a line below what there is', () => {
    const alone = draw({ ...purchases, unseen: [] })
    expect(draw({ ...purchases, ...ofSaved, movesOn: true }).textContent).toBe(`${alone.textContent}${NOT_YET}`)
  })
})

describe('a chart with something to draw beside it', () => {
  it.each<[string, Partial<Props>]>([
    ['a line', purchases],
    ['bars', { ...purchases, viewMode: 'bar-grouped' }],
    ['a pie', { ...purchases, viewMode: 'pie' }],
    ['a table', { ...purchases, viewMode: 'table' }],
    ['a funnel', steps('purchase', 'wishlist_added', 9, 0)],
    ['a split funnel', { ...steps('purchase', 'wishlist_added', 9, 0), breakdowns: ['$country'] }],
    ['a retention', cameBack('purchase', 'wishlist_added', 9, 4)],
    ['a split retention', { ...cameBack('purchase', 'wishlist_added', 9, 4), breakdowns: ['$country'] }],
    ['paths', between('purchase', 'wishlist_added', 9n)],
  ])('says so in a line below: %s', (_, props) => {
    // Without a size, which happy-dom doesn't have, a funnel draws nothing.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
    const marksOf = (container: Element) => container.querySelectorAll('svg *, td').length
    for (const compact of [false, true]) {
      const alone = draw({ ...props, compact, unseen: [] })
      const container = draw({ ...props, compact, movesOn: true })
      expect(marksOf(alone)).toBeGreaterThan(0)
      expect(marksOf(container)).toBe(marksOf(alone))
      expect(container.textContent).toBe(`${alone.textContent}${NONE_YET}`)
    }
  })

  // A new event is mostly a later step, since something a project already has comes before it.
  it('asks there too whether another event was meant', () => {
    const onTakeAlike = vi.fn()
    draw({ ...steps('purchase', 'wishlist_add', 9, 0), unseen: ['wishlist_add'], alike: 'wishlist_added', onTakeAlike })
    expect(screen.getByText(sentence('Did you mean wishlist_added?'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'wishlist_added' }))
    expect(onTakeAlike).toHaveBeenCalledTimes(1)
  })

  it('says nothing once all of them are in', () => {
    expect(draw({ ...purchases, unseen: [] }).textContent).not.toContain('yet')
  })
})
