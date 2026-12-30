import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useMemo } from 'react'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Candlestick } from '@/components/charts/candlestick'
import { CandlestickChart as VendoredCandlestickChart } from '@/components/charts/candlestick-chart'
import type { SeriesColor } from '@/lib/event-colors'
import type { ChartPart } from '@/lib/insights-link'
import { sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { nextZoneBucket } from '@/lib/timezone'
import { CANDLE_SOURCE_GRANULARITY, type Candle, type CandleGranularity } from '../candlesticks'
import { fillBucketGrid } from '../helpers'
import { formatAxisValue, formatValue, type ValueFormat } from '../value-format'
import { AnnotationBands } from './annotation-bands'
import { AnnotationLayer } from './annotation-layer'
import { ChartNotesProvider, useChartNotes } from './chart-notes'
import { candleTicks, useChartMargin } from './common'
import { ChartTooltip, type DateLabelFormatters, DateLabelProvider, XAxis } from './date-labels'
import { DragRangeBar } from './drag-range-bar'
import { formatAxisDate, formatTooltipDate, formatTooltipTitle, formatWithinBucket, spansMultipleDays } from './helpers'
import { Grid, YAxis } from './y-axis'

const CANDLE_CAPTIONS = {
  [Granularity.HOUR]: msg`One candle per hour, using complete minutes.`,
  [Granularity.DAY]: msg`One candle per day, using complete hours.`,
  [Granularity.WEEK]: msg`One candle per week, using complete days.`,
  [Granularity.MONTH]: msg`One candle per month, using complete days.`,
}

export const CandleCaption = ({ granularity }: { granularity: CandleGranularity }) => (
  <p className="text-xs text-faint">
    {i18n._(CANDLE_CAPTIONS[granularity])}
    {sentenceGap()}
    <Trans>The body shows the first and last values. The wicks show the low and high.</Trans>
  </p>
)

export function CandlestickChart({
  data,
  seriesNames,
  seriesColors,
  seriesParts,
  granularity,
  timeZone,
  valueFormat,
}: {
  data: Candle[]
  // Of the one series the candles are of.
  seriesNames: string[]
  seriesColors: SeriesColor[]
  seriesParts?: readonly ChartPart[]
  granularity: CandleGranularity
  timeZone: string
  valueFormat?: ValueFormat
}) {
  const dates = useMemo<DateLabelFormatters>(() => {
    const withDay =
      granularity === Granularity.HOUR &&
      spansMultipleDays(
        data.map(({ date }) => date),
        timeZone,
      )
    const formatDate = (date: Date) => formatTooltipDate(date, granularity, timeZone)
    return {
      axis: date => formatAxisDate(date, granularity, timeZone, withDay),
      tooltip: formatDate,
      title: formatDate,
      within: (date, start) => formatWithinBucket(date, start, granularity, timeZone),
      bucketEnd: start => nextZoneBucket(start, granularity, timeZone),
    }
  }, [data, granularity, timeZone])
  // Far from 0 the short form can read alike all the way up: 34.2K for both 34,215 and 34,216.
  const formatTick = useMemo(() => {
    const ticks = candleTicks(data)
    const isShort = new Set(ticks.map(tick => formatAxisValue(tick, valueFormat))).size === ticks.length
    return (value: number) => (isShort ? formatAxisValue(value, valueFormat) : formatValue(value, valueFormat, 'full'))
  }, [data, valueFormat])
  // A bucket with no value has no candle, and keeps its place between those that have one.
  const buckets = useMemo(() => {
    const starts = data.map(({ date }) => date.getTime())
    return fillBucketGrid(starts, granularity, timeZone, Number.NEGATIVE_INFINITY).map(ms => ({ date: new Date(ms) }))
  }, [data, granularity, timeZone])
  const notes = useChartNotes(buckets, dates, true)
  const margin = useChartMargin(data, 0, formatTick, { candles: true, ...notes.room })
  const xDomain = useMemo<[Date, Date] | undefined>(() => {
    const first = data[0]?.date
    const last = data.at(-1)?.date
    return first && last ? [first, last] : undefined
  }, [data])

  const source = CANDLE_SOURCE_GRANULARITY[granularity]
  const formatSourceTime = (date: Date) =>
    source === Granularity.DAY
      ? formatTooltipTitle(date, timeZone)
      : formatTooltipDate(date, Granularity.HOUR, timeZone)
  const tooltipRows = (point: Record<string, unknown>) => {
    const first = formatSourceTime(point.firstAt as Date)
    const last = formatSourceTime(point.lastAt as Date)
    const color = Number(point.close) >= Number(point.open) ? 'var(--positive)' : 'var(--negative)'
    return [
      { label: t`First · ${first}`, value: formatValue(Number(point.open), valueFormat, 'full'), color },
      { label: t`High`, value: formatValue(Number(point.high), valueFormat, 'full'), color },
      { label: t`Low`, value: formatValue(Number(point.low), valueFormat, 'full'), color },
      { label: t`Last · ${last}`, value: formatValue(Number(point.close), valueFormat, 'full'), color },
    ]
  }
  return (
    <DateLabelProvider value={dates}>
      <ChartNotesProvider value={notes}>
        <VendoredCandlestickChart
          aspectRatio="auto"
          className="h-70 w-full"
          data={data}
          margin={margin}
          xDomain={xDomain}
          xDomainSlotCount={Math.max(22, buckets.length)}
          candleGap={0.45}
          animationDuration={350}
        >
          <Grid />
          <XAxis />
          <YAxis formatValue={formatTick} />
          <AnnotationBands />
          <Candlestick positiveFill="var(--positive)" negativeFill="var(--negative)" showHoverFade={false} />
          <AnnotationLayer />
          <DragRangeBar names={seriesNames} colors={seriesColors} parts={seriesParts} />
          <ChartTooltip rows={tooltipRows} showDots={false} />
        </VendoredCandlestickChart>
        <CandleCaption granularity={granularity} />
      </ChartNotesProvider>
    </DateLabelProvider>
  )
}
