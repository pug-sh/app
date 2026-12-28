import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useCallback, useMemo } from 'react'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Candlestick } from '@/components/charts/candlestick'
import { CandlestickChart as VendoredCandlestickChart } from '@/components/charts/candlestick-chart'
import { sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { nextZoneBucket } from '@/lib/timezone'
import { CANDLE_SOURCE_GRANULARITY, type Candle, type CandleGranularity } from '../candlesticks'
import { formatAxisValue, formatValue, type ValueFormat } from '../value-format'
import { AnnotationBands } from './annotation-bands'
import { AnnotationLayer } from './annotation-layer'
import { ChartNotesProvider, useChartNotes } from './chart-notes'
import { useChartMargin } from './common'
import { ChartTooltip, type DateLabelFormatters, DateLabelProvider, XAxis } from './date-labels'
import { formatAxisDate, formatTooltipDate, formatTooltipTitle, formatWithinBucket, spansMultipleDays } from './helpers'
import { Grid, YAxis } from './y-axis'

const CANDLE_CAPTIONS = {
  [Granularity.HOUR]: msg`One candle per hour, using complete minutes.`,
  [Granularity.DAY]: msg`One candle per day, using complete hours.`,
  [Granularity.WEEK]: msg`One candle per week, using complete days.`,
  [Granularity.MONTH]: msg`One candle per month, using complete days.`,
}

export function CandlestickChart({
  data,
  granularity,
  timeZone,
  valueFormat,
}: {
  data: Candle[]
  granularity: CandleGranularity
  timeZone: string
  valueFormat?: ValueFormat
}) {
  const rows = useMemo(() => data.map(candle => ({ ...candle, series0: candle.low, series1: candle.high })), [data])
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
  const formatTick = useCallback((value: number) => formatAxisValue(value, valueFormat), [valueFormat])
  const notes = useChartNotes(rows, dates)
  const margin = useChartMargin(rows, 2, formatTick, notes.room)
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
          data={rows}
          margin={margin}
          xDomain={xDomain}
          xDomainSlotCount={Math.max(22, data.length)}
          candleGap={0.45}
          animationDuration={350}
        >
          <Grid />
          <XAxis />
          <YAxis formatValue={formatTick} />
          <AnnotationBands />
          <Candlestick positiveFill="var(--positive)" negativeFill="var(--negative)" showHoverFade={false} />
          <AnnotationLayer />
          <ChartTooltip rows={tooltipRows} showDots={false} />
        </VendoredCandlestickChart>
        <p className="text-xs text-faint">
          {i18n._(CANDLE_CAPTIONS[granularity])}
          {sentenceGap()}
          <Trans>The body shows the first and last values. The wicks show the low and high.</Trans>
        </p>
      </ChartNotesProvider>
    </DateLabelProvider>
  )
}
