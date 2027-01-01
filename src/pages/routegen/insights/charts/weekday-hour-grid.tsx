import { plural, t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { type CSSProperties, type KeyboardEvent, memo, useMemo, useRef, useState } from 'react'
import {
  AggregationType,
  type InsightQuerySpec,
  type WeekdayHourResult,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { TOOLTIP_PANEL_CLASS_NAME } from '@/components/charts/tooltip/tooltip-box'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { getSeriesColor } from '@/lib/event-colors'
import { type NameOf, nameUnlisted } from '@/lib/saved-events'
import { cn } from '@/lib/utils'
import { aggregations } from '../constants'
import type { ValueFormat } from '../value-format'
import { formatHourly, type HourSquare, weekdayHour } from '../weekday-hour'
import { CardRows } from './card-rows'
import { Figures } from './figures'

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const ROW = cn('grid grid-cols-[2.5rem_repeat(24,minmax(0,1fr))]')
const LAST = 7 * HOURS.length - 1

// Where a key goes from a square, or undefined for a key that is the page's.
const squareAfter = (at: number, { key, ctrlKey, metaKey }: KeyboardEvent) => {
  const first = at - (at % HOURS.length)
  const last = first + HOURS.length - 1
  if (key === 'ArrowLeft') return Math.max(first, at - 1)
  if (key === 'ArrowRight') return Math.min(last, at + 1)
  if (key === 'ArrowUp') return at - HOURS.length < 0 ? at : at - HOURS.length
  if (key === 'ArrowDown') return at + HOURS.length > LAST ? at : at + HOURS.length
  if (key === 'Home') return ctrlKey || metaKey ? 0 : first
  if (key === 'End') return ctrlKey || metaKey ? LAST : last
  return undefined
}

const numbersOf = ({ value, hours }: HourSquare, measure: string, format?: ValueFormat) =>
  value === undefined
    ? []
    : [
        { label: measure, value: formatHourly(value, format, 'full') },
        { label: t`Average of`, value: plural(hours, { one: '# such hour', other: '# such hours' }) },
      ]

const Square = memo(
  ({
    square,
    at,
    measure,
    valueFormat,
    active,
    stop,
  }: {
    square: HourSquare
    at: number
    measure: string
    valueFormat?: ValueFormat
    active: boolean
    stop: boolean
  }) => {
    const { value, shade, title, hour, weekday } = square
    const none = value === undefined ? t`No full hour in this time range` : undefined
    return (
      // The gap between two squares is inside them, so that a pointer on its way to the next one never leaves the grid.
      <div
        role="gridcell"
        data-at={at}
        tabIndex={stop ? 0 : -1}
        className={cn(
          'relative rounded-[6.5px] bg-clip-content p-[1.5px] @max-lg:rounded-[4px] @max-lg:p-px',
          // Hollow without a number, since any grey would read as a quiet hour.
          shade === undefined
            ? 'outline -outline-offset-[2.5px] outline-border @max-lg:-outline-offset-2'
            : 'bg-[color-mix(in_oklab,var(--event)_var(--shade),transparent)] outline-none',
          active && 'ring-[1.5px] ring-(--event)',
        )}
        style={shade === undefined ? undefined : ({ '--shade': `${shade}%` } as CSSProperties)}
      >
        <span className="sr-only">{none ?? formatHourly(value ?? 0, valueFormat, 'full')}</span>
        {active ? (
          <div
            aria-hidden
            className={cn(
              TOOLTIP_PANEL_CLASS_NAME,
              'pointer-events-none absolute left-1/2 z-30 w-max bg-chart-tooltip-background print:hidden',
              weekday > 3 ? 'bottom-full mb-1' : 'top-full mt-1',
            )}
            // To the right of the first hour, to the left of the last, and in between by as much: never past the grid.
            style={{ transform: `translateX(${(hour / (HOURS.length - 1)) * -100}%)` }}
          >
            <CardRows title={title} rows={numbersOf(square, measure, valueFormat)} note={none} />
          </div>
        ) : null}
      </div>
    )
  },
)
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
Square.displayName = 'Square'

// `spec` is the one the answer was asked with. The box around it has to be a `@container`.
export const WeekdayHourGrid = ({
  result,
  spec,
  nameOf = nameUnlisted,
  valueFormat,
  compact = false,
}: {
  result: WeekdayHourResult
  spec: InsightQuerySpec
  nameOf?: NameOf
  valueFormat?: ValueFormat
  compact?: boolean
}) => {
  // The colours below are the active theme's.
  useAtomValue(themeRevisionAtom)
  const grid = useRef<HTMLDivElement>(null)
  // The square whose card is open, and the one that the Tab key goes to.
  const [active, setActive] = useState<number>()
  const [stop, setStop] = useState(0)
  const { rows, figures } = useMemo(() => weekdayHour(result, valueFormat), [result, valueFormat])

  const [counted] = spec.events
  const kind = counted?.event?.kind ?? ''
  const { line, dot } = getSeriesColor(kind)
  const aggregation = counted?.aggregation || AggregationType.TOTAL
  const measure = aggregations().find(({ value }) => value === aggregation)?.label ?? ''

  const squareAt = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement) || !grid.current?.contains(target)) return undefined
    const at = target.closest<HTMLElement>('[data-at]')?.dataset.at
    return at === undefined ? undefined : Number(at)
  }

  return (
    <div className={cn('flex flex-col', compact ? 'h-full min-h-0 gap-3' : 'gap-4')}>
      <Figures figures={figures} name={nameOf(kind) || t`Any event`} dot={dot} compact={compact} wraps />
      <div
        ref={grid}
        role="grid"
        aria-label={t`Weekday and hour`}
        className={cn('flex flex-col', compact && 'min-h-0 flex-1')}
        style={{ '--event': line } as CSSProperties}
        onPointerOver={event => setActive(squareAt(event.target))}
        onPointerLeave={() => setActive(squareAt(document.activeElement))}
        onFocus={event => {
          const at = squareAt(event.target)
          setActive(at)
          setStop(at ?? 0)
        }}
        onBlur={() => setActive(undefined)}
        onKeyDown={event => {
          const at = squareAt(event.target)
          const next = at === undefined ? undefined : squareAfter(at, event)
          if (next === undefined) return
          event.preventDefault()
          grid.current?.querySelector<HTMLElement>(`[data-at="${next}"]`)?.focus()
        }}
      >
        <div role="row" className={cn(ROW, 'order-last pt-1 text-xs text-muted-foreground tabular-nums')}>
          <span role="columnheader" aria-label={t`Weekday`} />
          {HOURS.map(hour => {
            const digits = String(hour).padStart(2, '0')
            return (
              <span key={hour} role="columnheader" aria-label={`${digits}:00`} className="pl-px whitespace-nowrap">
                {hour % 3 === 0 ? <span className={hour % 6 === 0 ? '' : '@max-3xs:hidden'}>{digits}</span> : null}
              </span>
            )
          })}
        </div>
        {rows.map(({ day, squares }, row) => (
          <div key={day} role="row" className={cn(ROW, compact ? 'min-h-0 flex-1' : 'h-[37px] @max-lg:h-7')}>
            <span role="rowheader" className="self-center text-xs leading-none text-muted-foreground">
              {day}
            </span>
            {squares.map((square, column) => {
              const at = row * HOURS.length + column
              return (
                <Square
                  key={at}
                  square={square}
                  at={at}
                  measure={measure}
                  valueFormat={valueFormat}
                  active={active === at}
                  stop={stop === at}
                />
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
