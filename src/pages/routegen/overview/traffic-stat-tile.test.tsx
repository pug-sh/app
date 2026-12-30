import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ReactNode, useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DataPointSchema,
  Granularity,
  InsightType,
  type QueryRequest,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { speak } from '@/test/speak'
import type { CompareTo } from '../dashboards/compare-query'
import type { TrafficStatId } from './traffic-queries'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, projectHeaderAtom: atom({ 'x-project-id': 'p1' }), activeProjectTimezoneAtom: atom('UTC') }
})

// happy-dom reports the container as 0x0, and an unsized chart renders nothing at all.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 200, height: 40 }),
}))

const { TrafficStatTile } = await import('./traffic-stat-tile')

const day = (d: number) => new Date(Date.UTC(2026, 6, d))

// A date of another year than now's would say which.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: day(20) }))
afterEach(() => void vi.useRealTimers())

const trends = (points: [number, number][]) => ({
  result: {
    case: 'trends',
    value: {
      series: [
        create(TrendSeriesSchema, {
          points: points.map(([d, value]) => create(DataPointSchema, { time: timestampFromDate(day(d)), value })),
        }),
      ],
    },
  },
})

const statTile = (statId: TrafficStatId, range: { from: Date; to: Date }, compareTo: CompareTo) => (
  <TrafficStatTile
    statId={statId}
    nav={{ kind: 'page_view', name: 'page_view' }}
    selected={false}
    onSelect={() => {}}
    range={range}
    granularity={Granularity.DAY}
    filters={[]}
    compareTo={compareTo}
  />
)

const pageviews = (range: { from: Date; to: Date }, compareTo: CompareTo = 'prior') =>
  statTile('pageviews', range, compareTo)

// 12 in the window on screen (from day 8) and 0 in every window before it.
const nothingBefore = async (req: QueryRequest) => {
  if (req.spec?.insightType === InsightType.TRENDS) {
    return trends([
      [8, 5],
      [9, 0],
      [10, 7],
    ])
  }
  const total = req.timeRange?.from?.seconds === timestampFromDate(day(8)).seconds ? 12 : 0
  return { result: { case: 'segmentation', value: { total } } }
}

// Totals by where a window starts: the live one (day 8), a week before it (day 1), anything else.
const byStart = async (req: QueryRequest) => {
  if (req.spec?.insightType === InsightType.TRENDS) return trends([])
  const from = req.timeRange?.from?.seconds
  let total = 999
  if (from === timestampFromDate(day(8)).seconds) total = 12
  if (from === timestampFromDate(day(1)).seconds) total = 10
  return { result: { case: 'segmentation', value: { total } } }
}

const segmentationStarts = () =>
  query.mock.calls
    .map(([req]) => req as QueryRequest)
    .filter(req => req.spec?.insightType === InsightType.SEGMENTATION)
    .map(req => (req.timeRange?.from ? timestampDate(req.timeRange.from) : undefined))

// The note is one line whose window name drops out of a narrow tile, so its words sit in two elements.
const note = () =>
  [...document.querySelectorAll('button span')].map(el => el.textContent).find(text => text?.startsWith('no data'))

// Requests go out on a timer, so one that shouldn't exist may not have been sent yet.
const nextTick = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))

// Pageviews over Jul 8 to 11, with a probe that notes whether `text` is on the page in each commit that
// changes compare. It reads in the layout phase, before the commit's effects run.
const textProbe = (text: string) => {
  const shown: boolean[] = []
  const Probe = ({ compareTo }: { compareTo: CompareTo }) => {
    useLayoutEffect(() => {
      shown.push(document.body.textContent?.includes(text) ?? false)
    }, [compareTo])
    return null
  }
  const view = (compareTo: CompareTo) => (
    <>
      {pageviews({ from: day(8), to: day(11) }, compareTo)}
      <Probe compareTo={compareTo} />
    </>
  )
  return { shown, view }
}

// Every window's total, with no trend under it.
const totalOf = (total: number) => async (req: QueryRequest) =>
  req.spec?.insightType === InsightType.TRENDS ? trends([]) : { result: { case: 'segmentation', value: { total } } }

// Only the live window starts on day 1, so the delta reads 12 against the prior window's 10.
const segmentation = (req: QueryRequest) => ({
  result: {
    case: 'segmentation',
    value: { total: req.timeRange?.from?.seconds === timestampFromDate(day(1)).seconds ? 12 : 10 },
  },
})

describe('TrafficStatTile', () => {
  it('makes a figure smaller that a language writes too wide for the tile', async () => {
    query.mockImplementation(totalOf(127_400))
    const fit = async (figure: RegExp) => {
      const { unmount } = render(pageviews({ from: day(8), to: day(11) }))
      const share = (await screen.findByText(figure)).style.getPropertyValue('--fit')
      unmount()
      return share
    }
    expect(await fit(/^127\.4K$/)).toBe('')
    speak('ru')
    expect(Number.parseFloat(await fit(/^127,4\sтыс\.$/))).toBeLessThan(24)
  })

  it('holds a placeholder, not a dash, from its first render until the figure lands', async () => {
    query.mockImplementation(() => new Promise(() => {}))
    render(pageviews({ from: day(8), to: day(11) }))
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByText('–')).toBeNull()
    await waitFor(() => expect(query).toHaveBeenCalled())
    expect(screen.getByText('Loading')).toBeTruthy()
  })

  // happy-dom lays nothing out, so this pins what keeps the tile whole. A duration has a space to break at, and its
  // second line crushed the label above it. Without the container, cqi measures the window and never shrinks a figure.
  it('keeps a figure on one line, sized by its tile', async () => {
    query.mockImplementation(async (req: QueryRequest) =>
      req.spec?.insightType === InsightType.TRENDS
        ? trends([])
        : { result: { case: 'segmentation', value: { total: 754 } } },
    )
    render(statTile('avgDuration', { from: day(1), to: day(4) }, 'prior'))
    const figure = await screen.findByText('12m 34s')
    expect(figure.classList).toContain('whitespace-nowrap')
    expect(figure.className).toMatch(/\d+cqi/)
    // The rule for display sizes can't reach a figure that sizes itself, so it asks for the title font.
    expect(figure.classList).toContain('font-title')
    expect(figure.parentElement?.classList).toContain('@container')
  })

  it('reads a hovered zero bucket into the headline in place of the delta', async () => {
    query.mockImplementation(async (req: QueryRequest) =>
      req.spec?.insightType === InsightType.TRENDS
        ? trends([
            [1, 5],
            [2, 0],
            [3, 7],
          ])
        : segmentation(req),
    )
    const { container } = render(
      <TrafficStatTile
        statId="pageviews"
        nav={{ kind: 'page_view', name: 'page_view' }}
        selected={false}
        onSelect={() => {}}
        range={{ from: day(1), to: day(4) }}
        granularity={Granularity.DAY}
        filters={[]}
        compareTo="prior"
      />,
    )
    await waitFor(() => expect(screen.getByText('20.0%')).toBeTruthy())
    await waitFor(() => expect(container.querySelector('svg[role="img"]')).toBeTruthy())
    expect(screen.queryByRole('img')).toBeNull()
    const sparkline = container.querySelector('svg[role="img"]') as SVGSVGElement

    fireEvent.pointerMove(sparkline, { clientX: 100 })
    expect(screen.getByText('0')).toBeTruthy()
    expect(screen.getByText(/^Jul\s2$/)).toBeTruthy()
    expect(screen.queryByText('20.0%')).toBeNull()

    fireEvent.pointerLeave(sparkline)
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getByText('20.0%')).toBeTruthy()
  })

  // An average of an empty day has no value, so the headline must never read one as zero.
  it("leaves an average's empty days out of its sparkline", async () => {
    query.mockImplementation(async (req: QueryRequest) =>
      req.spec?.insightType === InsightType.TRENDS
        ? trends([
            [1, 52],
            [3, 61],
          ])
        : segmentation(req),
    )
    const { container } = render(
      <TrafficStatTile
        statId="avgDuration"
        nav={{ kind: 'page_view', name: 'page_view' }}
        selected={false}
        onSelect={() => {}}
        range={{ from: day(1), to: day(4) }}
        granularity={Granularity.DAY}
        filters={[]}
        compareTo="prior"
      />,
    )
    await waitFor(() => expect(container.querySelector('svg[role="img"]')).toBeTruthy())

    fireEvent.pointerMove(container.querySelector('svg[role="img"]') as SVGSVGElement, { clientX: 100 })
    expect(screen.getByText(/^Jul\s[13]$/)).toBeTruthy()
  })

  it('says when the prior window failed, and retries it', async () => {
    let fail = true
    query.mockImplementation(async (req: QueryRequest) => {
      if (req.spec?.insightType === InsightType.TRENDS) return trends([])
      if (fail && req.timeRange?.from?.seconds !== timestampFromDate(day(1)).seconds) throw new Error('unavailable')
      return segmentation(req)
    })
    render(pageviews({ from: day(1), to: day(4) }))

    expect(await screen.findByText('Failed to load')).toBeTruthy()
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByText('20.0%')).toBeTruthy())
  })

  it('compares totals from the same range', async () => {
    const total = (value: number) => ({ result: { case: 'segmentation', value: { total: value } } })
    let holdPrior = false
    let landPrior = (_value: number) => {}
    query.mockImplementation(async (req: QueryRequest) => {
      if (req.spec?.insightType === InsightType.TRENDS) return trends([])
      const from = req.timeRange?.from?.seconds
      if (from === timestampFromDate(day(1)).seconds) return total(12)
      if (from === timestampFromDate(day(10)).seconds) return total(100)
      if (!holdPrior) return total(10)
      return new Promise(resolve => {
        landPrior = value => resolve(total(value))
      })
    })
    const { rerender } = render(pageviews({ from: day(1), to: day(4) }))
    await waitFor(() => expect(screen.getByText('20.0%')).toBeTruthy())

    holdPrior = true
    rerender(pageviews({ from: day(10), to: day(13) }))
    await waitFor(() => expect(screen.getByText('100')).toBeTruthy())
    expect(screen.queryByText(/%$/)).toBeNull()

    await act(async () => landPrior(80))
    await waitFor(() => expect(screen.getByText('25.0%')).toBeTruthy())
  })

  // The mirror: here the earlier window lands first, beside the total the hook kept from the old range.
  it('shows no delta for a new range until its own total lands', async () => {
    const total = (value: number) => ({ result: { case: 'segmentation', value: { total: value } } })
    let landCurrent = (_value: number) => {}
    query.mockImplementation(async (req: QueryRequest) => {
      if (req.spec?.insightType === InsightType.TRENDS) return trends([])
      const from = req.timeRange?.from?.seconds
      if (from === timestampFromDate(day(1)).seconds) return total(12)
      if (from !== timestampFromDate(day(10)).seconds) return total(10)
      return new Promise(resolve => {
        landCurrent = value => resolve(total(value))
      })
    })
    const { rerender } = render(pageviews({ from: day(1), to: day(4) }))
    await waitFor(() => expect(screen.getByText('20.0%')).toBeTruthy())

    rerender(pageviews({ from: day(10), to: day(13) }))
    await nextTick()
    expect(screen.queryByText(/%$/)).toBeNull()

    await act(async () => landCurrent(15))
    await waitFor(() => expect(screen.getByText('50.0%')).toBeTruthy())
  })

  it('compares against the same window a week earlier', async () => {
    query.mockImplementation(byStart)
    render(pageviews({ from: day(8), to: day(11) }, '1w'))
    await waitFor(() => expect(screen.getByText('20.0%')).toBeTruthy())
  })

  it("says so in the badge's place when the window picked held no data", async () => {
    query.mockImplementation(nothingBefore)
    const { container } = render(pageviews({ from: day(8), to: day(11) }, '1y'))
    await waitFor(() => expect(note()).toBe('no data 1 year ago'))

    // A hovered bucket's date takes the same place, and gives it back.
    await waitFor(() => expect(container.querySelector('svg[role="img"]')).toBeTruthy())
    const sparkline = container.querySelector('svg[role="img"]') as SVGSVGElement
    fireEvent.pointerMove(sparkline, { clientX: 100 })
    expect(note()).toBeUndefined()
    fireEvent.pointerLeave(sparkline)
    expect(note()).toBe('no data 1 year ago')
  })

  // Previous period is the default, which nobody picked: a project's first day would say it on every tile.
  it('stays quiet when the previous period held no data', async () => {
    query.mockImplementation(nothingBefore)
    render(pageviews({ from: day(8), to: day(11) }))
    await waitFor(() => expect(screen.getByText('12')).toBeTruthy())
    await waitFor(() => expect(segmentationStarts()).toHaveLength(2))
    await nextTick()
    expect(note()).toBeUndefined()
  })

  // The server answers 0 for an average of nothing and for a real 0% alike, so the tile can't say which it was.
  it('does not call an average of 0 no data', async () => {
    query.mockImplementation(nothingBefore)
    render(statTile('bounceRate', { from: day(8), to: day(11) }, '1w'))
    await waitFor(() => expect(screen.getByText('12.0%')).toBeTruthy())
    await waitFor(() => expect(segmentationStarts()).toHaveLength(2))
    await nextTick()
    expect(note()).toBeUndefined()
  })

  it('shows no delta and asks for no earlier window when compare is off', async () => {
    query.mockImplementation(byStart)
    render(pageviews({ from: day(8), to: day(11) }, 'off'))
    await waitFor(() => expect(screen.getByText('12')).toBeTruthy())
    await nextTick()
    expect(screen.queryByText(/%$/)).toBeNull()
    expect(segmentationStarts()).toEqual([day(8)])
  })

  // The hook clears a switched-off answer in an effect, a commit later, and RTL runs effects before
  // rerender returns. So the probe reads the page in the commit that switched, before any effect.
  it('drops the delta in the same render when compare turns off', async () => {
    query.mockImplementation(byStart)
    const { shown, view } = textProbe('20.0%')
    const { rerender } = render(view('1w'))
    await waitFor(() => expect(screen.getByText('20.0%')).toBeTruthy())
    const asked = query.mock.calls.length

    rerender(view('off'))
    expect(shown.at(-1)).toBe(false)
    await nextTick()
    expect(query.mock.calls.length).toBe(asked)
  })

  // The hook keeps the earlier window's answer when the window changes, and sets loading in an effect, so the
  // commit that switches still holds the old pair.
  it('drops the old delta in the render that switches to another window', async () => {
    query.mockImplementation(byStart)
    const { shown, view } = textProbe('20.0%')
    const { rerender } = render(view('1w'))
    await waitFor(() => expect(screen.getByText('20.0%')).toBeTruthy())

    rerender(view('4w'))
    expect(shown.at(-1)).toBe(false)
    await waitFor(() => expect(screen.getByText('98.8%')).toBeTruthy())
  })

  it('drops "no data" in the render that switches to another window', async () => {
    query.mockImplementation(nothingBefore)
    const { shown, view } = textProbe('no data')
    const { rerender } = render(view('1y'))
    await waitFor(() => expect(note()).toBe('no data 1 year ago'))

    rerender(view('1w'))
    expect(shown.at(-1)).toBe(false)
    await waitFor(() => expect(note()).toBe('no data 1 week ago'))
  })
})
