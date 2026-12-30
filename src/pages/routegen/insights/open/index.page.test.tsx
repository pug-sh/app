import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route } from 'wouter'
import { trackFeature } from '@/analytics/pug'
import { LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { questionLink } from '@/test/question-link'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import OpenLink from './index.page'
import cases from './link-cases.json'
import { openLink } from './question'

vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: vi.fn(),
}))

const GOOD = `#q=${cases[0].q}`
const PLACE = '/p/p1/insights/open'
const FEATURE = { featureId: 'insights.open_link', featureName: 'Open a chart by link' }

const timeRange = { from: { seconds: 1_796_083_200n }, to: { seconds: 1_798_594_200n } }
const signup = { event: { kind: 'signup' } }
const filter = (value: string) => ({ property: '$os', operator: 1, source: 1, value })
const either = questionLink({
  spec: {
    insightType: InsightType.TRENDS,
    events: [signup],
    filterGroups: [{ operator: LogicalOperator.OR, filters: [filter('iOS'), filter('Android')] }],
  },
  timeRange,
  granularity: Granularity.DAY,
})
const oneNumber = questionLink({
  spec: { insightType: InsightType.SEGMENTATION, events: [signup] },
  timeRange,
  granularity: Granularity.DAY,
})
const newType = questionLink({
  spec: { insightType: 99 as InsightType, events: [signup] },
  timeRange,
  granularity: Granularity.DAY,
})

const open = (hash: string) => {
  window.history.replaceState(null, '', PLACE + hash)
  render(
    <Route path="/p/:projectId/insights/open">
      <OpenLink />
    </Route>,
  )
}
const place = () => window.location.pathname + window.location.search

beforeEach(() => vi.mocked(trackFeature).mockReset())

describe('a link to a chart', () => {
  it('opens Insights in its place, on the chart', async () => {
    const pages = window.history.length
    open(GOOD)

    await waitFor(() => expect(place()).toBe(`/p/p1/insights?${openLink(GOOD).search}`))
    expect(window.location.hash).toBe('')
    expect(window.history.length).toBe(pages)
    // Without it, Insights would open as it was left where it was left on the same chart.
    expect(window.history.state).toEqual({ openedChart: expect.any(Number) })
    expect(vi.mocked(trackFeature).mock.calls).toEqual([[FEATURE, { outcome: 'opened' }]])
  })

  it.each([
    ['damaged', GOOD.slice(0, -5), 'The link is incomplete. Copy all of it and try again.'],
    [
      'either_or',
      either,
      'This chart uses events that match any of several filters. Insights can only show those that match all of them.',
    ],
    ['not_drawn', oneNumber, "This chart has something that Insights can't show."],
    ['newer', newType, "This chart has something that Insights can't show."],
  ])('says why it opens nothing: %s', (outcome, hash, reason) => {
    open(hash)

    expect(screen.getByRole('heading', { name: 'Insights' })).toBeTruthy()
    expect(screen.getByText("Couldn't open this chart")).toBeTruthy()
    expect(screen.getByText(reason)).toBeTruthy()
    expect(window.location.pathname).toBe(PLACE)
    expect(vi.mocked(trackFeature).mock.calls).toEqual([[FEATURE, { outcome }]])
  })

  it('opens the whole link when it is pasted over a cut one', async () => {
    open(GOOD.slice(0, -5))
    screen.getByText("Couldn't open this chart")

    act(() => {
      window.location.hash = GOOD
    })
    await waitFor(() => expect(place()).toBe(`/p/p1/insights?${openLink(GOOD).search}`))
  })

  it.each([GOOD.slice(0, -5), either, oneNumber])('marks its texts', hash => {
    speakTestLanguage()
    open(hash)
    expect(screen.getByText(wide("Couldn't open this chart"))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })
})
