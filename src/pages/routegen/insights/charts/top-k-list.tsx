import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { MotionConfig, motion } from 'motion/react'
import { type ReactNode, useMemo, useState } from 'react'
import { Link } from 'wouter'
import { AggregationType, TopKQuery_Dimension, type TopKRow } from '@/api/genproto/shared/insights/v1/insights_pb'
import { DEFAULT_CHART_ENTER_TRANSITION } from '@/components/charts/animation'
import { transitionWithDelay } from '@/components/charts/motion-utils'
import { themeStyleAtom } from '@/data/theme.atoms'
import { barInks } from '@/lib/bar-inks'
import { getIndexedColor } from '@/lib/event-colors'
import type { ChartPart } from '@/lib/insights-link'
import { formatDecimal, formatPercent } from '@/lib/intl'
import { useProjectPrefix } from '@/lib/project-path'
import { emptyValueLabel, propertyValueLabel } from '@/lib/property-values'
import { cn } from '@/lib/utils'
import { roomInCh } from '@/lib/wide-letters'
import { resolveIdentity } from '../../profiles/_identity'
import { othersLabel } from '../helpers'
import { topKShareInfo } from '../top-k'
import { formatValues, type ValueFormat } from '../value-format'
import { ROW_BUTTON, rowButton, usePartMenu } from './part-menu'

// Full-precision value for the hover title; compactNumber drops digits ("1.2K").
const exactValue = (row: TopKRow) => {
  const value = formatDecimal(row.value, 6)
  return row.isOthers ? t`${value}. Everything outside the top results, aggregated into a single bucket.` : value
}

// A shared dashboard has no project to link into.
const ProfileLink = ({ id, className, children }: { id: string; className?: string; children: ReactNode }) => {
  const prefix = useProjectPrefix()
  if (!prefix) {
    return (
      <span translate="no" className={cn('block truncate', className)}>
        {children}
      </span>
    )
  }
  return (
    <Link
      href={`${prefix}/profiles/${encodeURIComponent(id)}`}
      translate="no"
      className={cn('block truncate text-link hover:underline underline-offset-4', className)}
    >
      {children}
    </Link>
  )
}

const RowLabel = ({ row, dimension, property }: { row: TopKRow; dimension: TopKQuery_Dimension; property: string }) => {
  if (row.isOthers) {
    return (
      <span
        className="block truncate text-muted-foreground"
        title={t`Everything outside the top results, aggregated into a single bucket.`}
      >
        {othersLabel()}
      </span>
    )
  }

  if (dimension === TopKQuery_Dimension.USER) {
    // Only identified profiles are attached; the rest link by raw id.
    if (!row.profile) {
      return (
        <ProfileLink id={row.dimensionValue} className="font-mono">
          {row.dimensionValue}
        </ProfileLink>
      )
    }
    const identity = resolveIdentity(row.profile)
    const secondary = identity.email || row.profile.externalId || row.profile.id
    return (
      <div className="min-w-0">
        <ProfileLink id={row.profile.id} className={identity.isFallback ? 'font-mono' : undefined}>
          {identity.name}
        </ProfileLink>
        {secondary && secondary !== identity.name && (
          <span
            translate="no"
            className={cn('block truncate text-xs text-muted-foreground', !identity.email && 'font-mono')}
          >
            {secondary}
          </span>
        )}
      </div>
    )
  }

  // A real bucket the backend ranks (isOthers is false on it) and often the largest, so it can't render blank.
  // Muted, like the overflow row, to read as a marker rather than a value.
  if (!row.dimensionValue) {
    return (
      <span
        className="block truncate text-muted-foreground"
        title={t`Events carrying no value for this property. Ranked as a real bucket, not an error.`}
      >
        {emptyValueLabel(property)}
      </span>
    )
  }

  // Property and event-kind values are arbitrary human-readable strings (search
  // terms, plan names and so on), so render them in the regular font, not mono.
  return (
    <span translate="no" className="block truncate" title={row.dimensionValue}>
      {propertyValueLabel(property, row.dimensionValue)}
    </span>
  )
}

const valueLabel = (property: string, value: string) =>
  value ? propertyValueLabel(property, value) : emptyValueLabel(property)

// What a row counts, and none for what no filter asks for, nor for a person, whose name leads to them.
const partOf = (row: TopKRow, dimension: TopKQuery_Dimension, property: string): ChartPart | undefined => {
  if (row.isOthers) return undefined
  if (dimension === TopKQuery_Dimension.EVENT_KIND) return { kind: row.dimensionValue }
  return dimension === TopKQuery_Dimension.PROPERTY ? { values: { [property]: row.dimensionValue } } : undefined
}

// One-line coverage summary above the list: how many values are ranked and,
// for additive metrics, how much of the total they cover vs the $others bucket.
const CoverageSummary = ({
  rankedCount,
  othersShare,
  showShare,
}: {
  rankedCount: number
  othersShare: number | null
  showShare: boolean
}) => {
  const parts = [t`Top ${rankedCount}`]
  if (showShare && othersShare !== null) {
    const ranked = formatPercent((1 - othersShare) * 100, 1)
    const rest = formatPercent(othersShare * 100, 1)
    const others = othersLabel()
    parts.push(t`${ranked} of total`, t`${rest} in ${others}`)
  } else if (showShare) {
    parts.push(t`all values shown`)
  }
  return <p className="shrink-0 text-xs text-muted-foreground tabular-nums">{parts.join(' · ')}</p>
}

// Ranked list for top-k results in the "row is the bar" style, each row filled in its own palette colour, with the
// vendored charts' enter transition and hover dimming. Rows arrive metric-descending with the
// synthetic $others bucket (identified by isOthers, not by label) last.
export const TopKList = ({
  rows,
  dimension,
  property = '',
  metric,
  omitOthers = false,
  compact = false,
  valueFormat,
}: {
  rows: TopKRow[]
  dimension: TopKQuery_Dimension
  property?: string
  metric: AggregationType
  omitOthers?: boolean
  compact?: boolean
  valueFormat?: ValueFormat
}) => {
  const [hovered, setHovered] = useState<number | null>(null)
  const { leads, open, shown, menu } = usePartMenu('row')
  // Each row's, where it leads somewhere. Kept, since a hover draws every row again.
  const parts = useMemo(
    () =>
      rows.map(row => {
        const part = partOf(row, dimension, property)
        return part && leads(part) ? part : undefined
      }),
    [rows, dimension, property, leads],
  )
  // The row whose menu is open, found by what it counts: another answer has rows of its own.
  const opened = shown ? parts.findIndex(part => JSON.stringify(part) === JSON.stringify(shown)) : -1
  // That one, or else the one pointed at.
  const lit = opened < 0 ? hovered : opened
  const { bars } = useAtomValue(themeStyleAtom)
  // The bars compare the ranked values; the catch-all is often larger than all of them and runs full width.
  const ranked = rows.filter(row => !row.isOthers)
  const maxValue = Math.max(...(ranked.length > 0 ? ranked : rows).map(row => row.value), 0)
  const values = formatValues(
    rows.map(row => row.value),
    valueFormat,
    'full',
  )
  const valueWidth = `${Math.max(...values.map(roomInCh), 4)}ch`
  const { total, rankedCount, showShare, othersShare } = topKShareInfo(rows, metric, omitOthers)
  const revealKey = rows.map(row => `${row.dimensionValue}:${row.value}`).join('|')
  // The rank control keeps its property across a dimension switch, so only property rows are named by it.
  const labelProperty = dimension === TopKQuery_Dimension.PROPERTY ? property : ''

  return (
    <MotionConfig reducedMotion="user">
      <div className={cn('flex flex-col gap-2', compact ? 'h-full min-h-0' : 'mt-2')}>
        <CoverageSummary rankedCount={rankedCount} othersShare={othersShare} showShare={showShare} />
        <div
          className={compact ? 'min-h-0 flex-1 overflow-y-auto overflow-x-hidden' : undefined}
          onMouseLeave={() => setHovered(null)}
        >
          {rows.map((row, i) => {
            const fill = row.isOthers ? 'var(--muted-foreground)' : getIndexedColor(i).dot
            const barWidth = maxValue > 0 ? Math.min(Math.max((row.value / maxValue) * 100, 0.5), 100) : 0
            const inks = row.isOthers ? undefined : barInks(bars)
            let barOpacity = row.isOthers ? 0.12 : bars
            // Any stronger, and the text on a strong one stops reading. The other rows fade either way.
            if (lit === i && !inks) barOpacity += 0.12
            const part = parts[i]
            const button =
              part &&
              rowButton(i === opened, (under, byKeyboard) =>
                open(part, valueLabel(labelProperty, row.dimensionValue), under, byKeyboard),
              )
            return (
              <div
                key={row.isOthers ? '$__others' : `${i}-${row.dimensionValue}`}
                className={cn(
                  'relative mb-0.5 flex items-center gap-2 overflow-hidden rounded-md px-2 transition-opacity duration-200 last:mb-0',
                  compact ? 'py-1.5' : 'py-2',
                  lit !== null && lit !== i && 'opacity-45',
                  part && ROW_BUTTON,
                )}
                style={inks}
                onMouseEnter={() => setHovered(i)}
                {...button}
              >
                <motion.span
                  key={revealKey}
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 left-0 origin-left rounded-md transition-opacity duration-200"
                  style={{ width: `${barWidth}%`, background: fill, opacity: barOpacity }}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={transitionWithDelay(DEFAULT_CHART_ENTER_TRANSITION, Math.min(i, 12) * 0.04)}
                />
                <span className="relative w-5 shrink-0 text-right text-xs font-mono tabular-nums text-faint">
                  {row.isOthers ? '·' : i + 1}
                </span>
                <div className="relative min-w-0 flex-1 text-xs">
                  <RowLabel row={row} dimension={dimension} property={labelProperty} />
                </div>
                <span
                  className="relative shrink-0 text-right text-xs font-medium tabular-nums"
                  style={{ minWidth: valueWidth }}
                  title={exactValue(row)}
                >
                  {values[i]}
                </span>
                {showShare && (
                  <span className="relative w-11 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                    {formatPercent((row.value / total) * 100, 1)}
                  </span>
                )}
              </div>
            )
          })}
        </div>
        {menu}
      </div>
    </MotionConfig>
  )
}
