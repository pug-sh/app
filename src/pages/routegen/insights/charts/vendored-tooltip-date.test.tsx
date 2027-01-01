import { render, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ChartContextValue, ChartProvider, useChartStable } from '@/components/charts/chart-context'
import type { SeriesColor } from '@/lib/event-colors'
import { LANGUAGES, type Language } from '@/lib/languages'
import { speak } from '@/test/speak'
import { inZone } from '@/test/timezone'
import { AreaChart } from './area-chart'
import { BarChart } from './bar-chart'
import { CHART_MARGIN, useVendoredChartPrep } from './common'
import { ChartTooltip } from './date-labels'
import { formatTooltipDate, formatTooltipTitle } from './helpers'
import { LineChart } from './line-chart'
import type { ChartPoint } from './types'

// The shells early-return under 10px and happy-dom reports the container as 0x0,
// so without a size nothing renders and every assertion below passes vacuously.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

// The hover pill only mounts once the enter phase settles and a pointer event lands,
// so driving it would test the vendored interaction machine rather than our seam.
// The wrapper's only job is the context it hands the tooltip, so stand in for the
// vendored tooltip and read that context back. Nothing else imports this module.
vi.mock('@/components/charts/tooltip', () => ({
  ChartTooltip: () => <output>{useChartStable().dateLabels.join('|')}</output>,
}))

const COLORS: SeriesColor[] = [{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }]

const HOURLY: ChartPoint[] = [
  { date: new Date('2026-07-19T00:00:00Z'), values: [1] },
  { date: new Date('2026-07-19T01:00:00Z'), values: [5] },
]

const tooltipLabels = (container: HTMLElement) => container.querySelector('output')?.textContent?.split('|') ?? []

// A day label gains its year outside the current one, so these hold only while "now" is in 2026.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-07-20T00:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

// The axis and the tooltip are siblings under the shell and re-provide the chart
// context independently, so each needs its own formatter. Feeding both the axis one
// drops the day from every hover, and an hourly range runs up to 14 days, so a bare
// "05:30" cannot say which day it lands on.
describe('vendored chart tooltip dates', () => {
  for (const [name, Chart] of [
    ['line', LineChart],
    ['area', AreaChart],
    ['bar', BarChart],
  ] as const) {
    it(`${name} chart hover labels carry the day, not just the clock time`, () => {
      const { container } = render(
        <Chart
          data={HOURLY}
          seriesNames={['page_view']}
          seriesColors={COLORS}
          granularity={Granularity.HOUR}
          timeZone="Asia/Kolkata"
        />,
      )

      // Asia/Kolkata is UTC+5:30, so midnight UTC is 05:30 local; the reporting zone
      // has to reach the tooltip too, not just the axis.
      expect(tooltipLabels(container)).toContain('Jul 19, 05:30')

      // The pill's ticker splits on spaces into month/day columns and renders only those two, so a
      // third token is dropped on screen while still reading correctly here. Padding rows are blank.
      for (const label of tooltipLabels(container).filter(Boolean)) {
        expect(label.split(' ').length).toBeLessThanOrEqual(2)
      }
    })
  }

  // The checks above read the labels as strings; this renders them through the real ticker, which drops any third token.
  it('keeps the clock in the hover pill', () => {
    const host = document.createElement('div')
    document.body.append(host)
    const data = HOURLY.map(p => ({ date: p.date }))
    const value = {
      data,
      dateLabels: HOURLY.map(p => formatTooltipDate(p.date, Granularity.HOUR, 'Asia/Kolkata')),
      width: 800,
      height: 400,
      margin: { ...CHART_MARGIN, left: 40, bottom: 40 },
      containerRef: { current: host },
      tooltipData: { point: data[1], index: 1, x: 100, yPositions: {} },
    } as unknown as ChartContextValue

    render(
      <ChartProvider value={value}>
        <ChartTooltip />
      </ChartProvider>,
    )

    expect(host.textContent).toContain('06:30')
  })
})

// Pure counterpart to the render assertions above: the two-token ceiling is a property of every
// granularity's label, not just the hourly one the charts are rendered with there.
describe('formatTooltipDate stays inside the ticker grammar', () => {
  const AT = new Date('2026-06-21T00:00:00Z')
  const LAST_YEAR = new Date('2025-12-15T00:00:00Z')

  // Both years, because fmtDay only appends one outside the current year; a same-year fixture
  // alone let the DAY branch ship three tokens.
  const FIXTURES = [
    ['this year', AT],
    ['a prior year', LAST_YEAR],
  ] as const
  const GRANULARITIES = [
    ['HOUR', Granularity.HOUR],
    ['DAY', Granularity.DAY],
    ['WEEK', Granularity.WEEK],
    ['MONTH', Granularity.MONTH],
  ] as const

  it.each(
    (Object.keys(LANGUAGES) as Language[]).flatMap(language =>
      GRANULARITIES.flatMap(([name, g]) =>
        FIXTURES.map(([when, at]) => [`${name} in ${when}`, language, g, at] as const),
      ),
    ),
  )('%s renders at most two ticker columns in %s', (_name, language, granularity, at) => {
    speak(language)
    expect(formatTooltipDate(at, granularity, 'Asia/Kolkata').split(' ').length).toBeLessThanOrEqual(2)
  })

  it('starts a month and a weekday with a capital in a language that writes them without one', () => {
    speak('ru')
    expect(formatTooltipDate(AT, Granularity.MONTH, 'UTC')).toBe('Июнь')
    expect(formatTooltipTitle(new Date('2026-12-20T12:00:00Z'), Granularity.DAY, 'UTC')).toBe('Вс, 20 дек.')
  })

  it('keeps the year on a day label inside the ticker grammar', () => {
    const label = formatTooltipDate(LAST_YEAR, Granularity.DAY, 'UTC')
    expect(label.split(' ')).toHaveLength(2)
    expect(label.replaceAll('\u00a0', ' ')).toBe('Dec 15, 2025')
  })

  // Chinese prints a year on its own as 2026年.
  it('leaves this year out of a week in a language that writes a word after it', () => {
    speak('zh')
    expect(formatTooltipDate(AT, Granularity.WEEK, 'UTC')).toBe('6月21日\u00a0–\u00a06月27日')
  })

  // Auckland springs forward on Sep 28 2025, mid-week for a Monday-anchored UTC bucket: counting
  // the end in host civil days moved it an hour back, onto the day before.
  it('ends the week six days on in the reporting zone, not the host one', () => {
    inZone('Pacific/Auckland', () => {
      const monday = new Date('2025-09-22T00:00:00Z')
      const label = formatTooltipDate(monday, Granularity.WEEK, 'UTC')
      expect(label.replaceAll('\u00a0', ' ')).toBe('Sep 22, 2025 - Sep 28, 2025')
    })
  })

  // Cairo falls back on the Thursday of its week of Oct 27 2025, so 144 elapsed hours land at 23:00
  // on the Saturday and the week read as ending a day early.
  it('ends the week six calendar days on when the reporting zone falls back', () => {
    inZone('UTC', () => {
      const monday = new Date('2025-10-26T21:00:00Z')
      const label = formatTooltipDate(monday, Granularity.WEEK, 'Africa/Cairo')
      expect(label.replaceAll('\u00a0', ' ')).toBe('Oct 27, 2025 - Nov 2, 2025')
    })
  })

  // The week's end falls back to the host's calendar when the reporting zone can't be read. Handed no date, as
  // a bucket index past a chart's end once did, that fallback built an Invalid Date and passed it to Intl,
  // which throws.
  it('names a week with no start without throwing', () => {
    expect(() => formatTooltipDate(undefined as unknown as Date, Granularity.WEEK, 'UTC')).not.toThrow()
  })

  // A range names its own months, so hoisting the first into the month column left "Jun  21 - Jun 27".
  it('keeps a week range whole rather than splitting its first month off', () => {
    const label = formatTooltipDate(AT, Granularity.WEEK, 'Asia/Kolkata')
    expect(label.split(' ')).toHaveLength(1)
    expect(label.replace(/\u00a0/g, ' ')).toBe('Jun 21 - Jun 27')
  })
})

// The numbers under it are the whole bucket's, not those of the day on which it begins.
describe('the heading of the box over a bucket', () => {
  const headed = (granularity: Granularity, start: string, timeZone = 'UTC') => {
    const data: ChartPoint[] = [{ date: new Date(start), values: [1] }]
    const { result } = renderHook(() => useVendoredChartPrep(data, ['a'], COLORS, granularity, timeZone))
    return result.current.dateLabelFormatters.title(data[0].date).replaceAll('\u00a0', ' ')
  }

  it('names the first and the last day of the week in a chart by week', () => {
    expect(headed(Granularity.WEEK, '2026-06-15T00:00:00Z')).toBe('Jun 15 – Jun 21')
    expect(headed(Granularity.WEEK, '2026-06-29T00:00:00Z')).toBe('Jun 29 – Jul 5')
    // A server from before v0.0.127 begins it on Sunday.
    expect(headed(Granularity.WEEK, '2026-06-14T00:00:00Z')).toBe('Jun 14 – Jun 20')
  })

  it('has the year of each of its days that is in another one', () => {
    expect(headed(Granularity.WEEK, '2025-12-29T00:00:00Z')).toBe('Dec 29, 2025 – Jan 4')
    expect(headed(Granularity.WEEK, '2025-12-22T00:00:00Z')).toBe('Dec 22, 2025 – Dec 28, 2025')
  })

  it('goes by the days of the reporting zone, also in the week in which its clocks go back', () => {
    expect(headed(Granularity.WEEK, '2026-06-14T18:30:00Z', 'Asia/Kolkata')).toBe('Jun 15 – Jun 21')
    expect(headed(Granularity.WEEK, '2026-10-26T04:00:00Z', 'America/New_York')).toBe('Oct 26 – Nov 1')
  })

  it.each<[Language, string]>([
    ['es', '29 jun – 5 jul'],
    ['pt', '29 de jun. – 5 de jul.'],
    ['ru', '29 июн. – 5 июл.'],
    ['zh', '6月29日 – 7月5日'],
  ])('names the week in %s', (language, week) => {
    speak(language)
    expect(headed(Granularity.WEEK, '2026-06-29T00:00:00Z')).toBe(week)
  })

  it('names the month in a chart by month, and the year if it is another one', () => {
    expect(headed(Granularity.MONTH, '2026-02-01T00:00:00Z')).toBe('February')
    expect(headed(Granularity.MONTH, '2025-12-01T00:00:00Z')).toBe('December 2025')
    speak('ru')
    expect(headed(Granularity.MONTH, '2025-12-01T00:00:00Z')).toBe('Декабрь 2025 г.')
  })

  it('names the month of the reporting zone, which can begin on the last day of the one before in UTC', () => {
    expect(headed(Granularity.MONTH, '2026-01-31T18:30:00Z', 'Asia/Kolkata')).toBe('February')
  })

  it('names the day in a chart by day', () => {
    expect(headed(Granularity.DAY, '2026-02-01T00:00:00Z')).toBe('Sun, Feb 1')
  })
})

describe('tooltip values', () => {
  it('shows no value for a bucket not reached yet, rather than a zero', () => {
    const pending: ChartPoint[] = [{ date: new Date('2026-07-21T00:00:00Z'), values: [0], pending: true }]
    const { result } = renderHook(() => useVendoredChartPrep(pending, ['a'], COLORS, Granularity.DAY, 'UTC'))

    const { chartData, tooltipRows } = result.current
    expect(tooltipRows(chartData[0]).map(row => row.value)).toEqual(['\u2013'])
  })
})
