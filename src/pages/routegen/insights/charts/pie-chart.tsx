import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { arc as d3Arc, pie as d3Pie, type PieArcDatum } from 'd3-shape'
import { useEffect, useState } from 'react'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { contrast } from '@/lib/color/contrast'
import { fromHex } from '@/lib/color/oklch'
import type { SeriesColor } from '@/lib/event-colors'
import { formatPercent } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { roomInCh } from '@/lib/wide-letters'
import { collapseValues, needsTotal, SERIES_COLLAPSE } from '../helpers'
import { formatValue, type ValueFormat } from '../value-format'
import type { ChartPoint } from './types'

export type PieSlice = {
  name: string
  value: number
  color: string
}

export const buildPieSlices = (
  data: ChartPoint[],
  seriesNames: string[],
  seriesColors: SeriesColor[],
  aggregations: AggregationType[],
  totals?: (number | undefined)[],
) =>
  seriesNames.map((name, index) => {
    const values = data.map(point => point.values[index] ?? 0).filter(value => !Number.isNaN(value))
    const aggregation = aggregations[index] ?? AggregationType.TOTAL
    return {
      name,
      value: totals?.[index] ?? collapseValues(values, SERIES_COLLAPSE[aggregation]),
      color: seriesColors[index]?.line ?? 'var(--muted-foreground)',
    }
  })

const WHITE = fromHex('#ffffff')
const NEAR_BLACK = fromHex('#171717')

// A label inside a slice is white or near-black, whichever its fill reads better against, in either mode. A fill
// that isn't a hex is an ink token, a mid-tone in both modes, which near-black reads on in light and white in dark.
const sliceInk = (fill: string) => {
  if (!/^#[0-9a-f]{6}$/i.test(fill)) return 'fill-[#171717] dark:fill-white'
  const ground = fromHex(fill)
  return contrast(WHITE, ground) >= contrast(NEAR_BLACK, ground) ? 'fill-white' : 'fill-[#171717]'
}

const percent = (value: number, total: number) => formatPercent((value / total) * 100, 1)
const labelName = (name: string, room = 16) => {
  if (roomInCh(name) <= room) return name
  let cut = name
  while (roomInCh(cut) > room - 1) cut = cut.slice(0, -1)
  return `${cut}…`
}

// Labels on very small arcs collide more than they help. Those slices remain
// named in the legend, through keyboard focus, and in the donut centre.
const MIN_LABEL_SHARE = 0.08

const pie = d3Pie<PieSlice>()
  .value(slice => slice.value)
  .sort(null)
  .padAngle(0.012)
const path = d3Arc<PieArcDatum<PieSlice>>().innerRadius(78).outerRadius(138).cornerRadius(3)

export const PieChart = ({
  data,
  seriesNames,
  seriesColors,
  aggregations,
  totals,
  compact = false,
  showLabels = true,
  valueFormat,
  className,
}: {
  data: ChartPoint[]
  seriesNames: string[]
  seriesColors: SeriesColor[]
  aggregations: AggregationType[]
  totals?: (number | undefined)[]
  compact?: boolean
  showLabels?: boolean
  valueFormat?: ValueFormat
  className?: string
}) => {
  const [activeName, setActiveName] = useState<string | null>(null)
  const collapsed = buildPieSlices(data, seriesNames, seriesColors, aggregations, totals)
  const hasNegativeValue = collapsed.some(slice => slice.value < 0)
  const slices = collapsed.filter(slice => slice.value > 0)
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  // Medians of several splits come to nothing together, so a slice says its median and no share. A split with a median
  // of 0 is one of them, though it has no slice.
  const addsUp = collapsed.length < 2 || !aggregations.some(needsTotal)
  const active = slices.find(slice => slice.name === activeName) ?? null

  useEffect(() => {
    if (activeName !== null && !active) setActiveName(null)
  }, [active, activeName])

  if (hasNegativeValue) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
        <Trans>Pie charts require non-negative values</Trans>
      </div>
    )
  }

  if (total === 0) return null

  const printed = (value: number) => formatValue(value, valueFormat, 'short')
  let middle: { figure: string; caption: string } | undefined
  if (active) {
    const share = addsUp ? ` · ${percent(active.value, total)}` : ''
    middle = { figure: labelName(active.name, 18), caption: `${printed(active.value)}${share}` }
  } else if (addsUp) {
    middle = { figure: printed(total), caption: t`total` }
  }

  return (
    <div
      className={cn(
        'flex min-h-64 w-full items-center justify-center',
        // Dashboard tiles have user-controlled width and height. Let the SVG's viewBox fit the
        // smaller available dimension rather than imposing a minimum height that gets clipped by
        // the tile shell.
        compact && 'h-full min-h-0 min-w-0',
        className,
      )}
    >
      <svg
        viewBox="-160 -160 320 320"
        preserveAspectRatio="xMidYMid meet"
        className={cn('block aspect-square w-full max-w-72', compact && 'h-full min-h-0 max-h-full max-w-full')}
        role="group"
        aria-label={t`Pie chart`}
      >
        {pie(slices).map((arc, index) => {
          const [labelX, labelY] = path.centroid(arc)
          const share = arc.data.value / total
          const shareText = percent(arc.data.value, total)
          const full = formatValue(arc.data.value, valueFormat, 'full')
          const spoken = addsUp ? `${full} (${shareText})` : full
          return (
            <g key={`${index}-${arc.data.name}`}>
              <path
                d={path(arc) ?? undefined}
                fill={arc.data.color}
                opacity={active === null || active.name === arc.data.name ? 0.9 : 0.3}
                className="outline-none transition-opacity focus:opacity-100"
                data-pie-slice={arc.data.name}
                tabIndex={0}
                role="img"
                aria-label={`${arc.data.name}: ${spoken}`}
                onMouseEnter={() => setActiveName(arc.data.name)}
                onMouseLeave={() => setActiveName(null)}
                onFocus={() => setActiveName(arc.data.name)}
                onBlur={() => setActiveName(null)}
              />
              {showLabels && share >= MIN_LABEL_SHARE ? (
                <text
                  x={labelX}
                  y={labelY}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className={cn('pointer-events-none font-medium text-xs', sliceInk(arc.data.color))}
                  aria-hidden
                  data-pie-label={arc.data.name}
                >
                  <tspan x={labelX} dy="-0.55em">
                    {labelName(arc.data.name)}
                  </tspan>
                  <tspan x={labelX} dy="1.2em" className="tabular-nums">
                    {addsUp ? shareText : printed(arc.data.value)}
                  </tspan>
                </text>
              ) : null}
            </g>
          )
        })}
        <text
          textAnchor="middle"
          y="-4"
          className="fill-foreground font-(family-name:--title-font) font-[max(500,var(--title-weight))] text-[22px] tabular-nums"
          data-pie-active-label
        >
          {middle?.figure}
        </text>
        <text textAnchor="middle" y="18" className="fill-muted-foreground text-xs">
          {middle?.caption}
        </text>
      </svg>
    </div>
  )
}
