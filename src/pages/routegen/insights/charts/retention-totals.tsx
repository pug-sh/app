import { Tooltip } from '@base-ui/react/tooltip'
import type { MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { ChevronRight, TriangleAlert } from 'lucide-react'
import { type CSSProperties, Fragment, type PointerEvent, type ReactNode, useId, useState } from 'react'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  type RetentionCohort,
  RetentionMeasure,
  type RetentionOverall,
  type RetentionResult,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { compactNumber } from '@/lib/format'
import { formatCount, formatList, formatShare, sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { retentionMeasures } from '../constants'
import { breakdownLabel } from '../helpers'
import {
  holdsMoney,
  roomNeeded,
  shadeOf,
  shadeTop,
  totalsColumns,
  totalsFall,
  totalsMeasure,
} from '../retention-totals'
import { formatAmount, formatTimes, type Room, shareInCell } from '../value-format'
import { fmtDay, formatRowDay, formatTooltipDate, labelWidth, rootScale } from './helpers'
import { heatStyle } from './retention-cohort'

const { UNIQUE_USERS, SUM, TOTAL } = AggregationType

type Words = { head: MessageDescriptor; all: MessageDescriptor; fall: MessageDescriptor }

const BY_DAY: Words = {
  head: msg({ context: 'over dates', message: 'Day' }),
  all: msg`All days`,
  fall: msg`Totals can fall, since a column counts only the days that are old enough for it.`,
}

const WORDS: Partial<Record<Granularity, Words>> = {
  [Granularity.HOUR]: {
    head: msg({ context: 'over dates', message: 'Hour' }),
    all: msg`All hours`,
    fall: msg`Totals can fall, since a column counts only the hours that are old enough for it.`,
  },
  [Granularity.WEEK]: {
    head: msg({ context: 'over dates', message: 'Week' }),
    all: msg`All weeks`,
    fall: msg`Totals can fall, since a column counts only the weeks that are old enough for it.`,
  },
  [Granularity.MONTH]: {
    head: msg({ context: 'over dates', message: 'Month' }),
    all: msg`All months`,
    fall: msg`Totals can fall, since a column counts only the months that are old enough for it.`,
  },
}

type Row = {
  key: string
  name: string
  // For the hover text, which has the room: the week's last day too, and the value of the split a day belongs to.
  fullName: string
  // Whether the name is the customer's word, and not to be translated.
  theirs?: boolean
  people: number
  values: number[]
  // Of a total: how many people each value is over.
  counted?: number[]
  // Of a value of the split, whose days open below it.
  open?: boolean
  // Of a day under one.
  indented?: boolean
}

// A week by its first day, as in the table of who came back: both ends with their years wouldn't fit.
const startName = (start: Date, granularity: Granularity, timeZone: string) => {
  if (granularity === Granularity.DAY) return formatRowDay(start, timeZone)
  if (granularity === Granularity.WEEK) return fmtDay(start, timeZone)
  return formatTooltipDate(start, granularity, timeZone)
}

const dayRows = (cohorts: RetentionCohort[], granularity: Granularity, timeZone: string, under?: Row): Row[] =>
  cohorts.map((cohort, i) => {
    const start = new Date(cohort.cohort)
    const name = startName(start, granularity, timeZone)
    const whole = granularity === Granularity.WEEK ? formatTooltipDate(start, granularity, timeZone) : name
    return {
      key: `${under?.key} ${i}`,
      name,
      fullName: under ? `${under.name} · ${whole}` : whole,
      theirs: under?.theirs,
      people: cohort.cohortSize,
      values: cohort.values,
      indented: !!under,
    }
  })

const totalRow = (key: string, name: string, total: RetentionOverall | undefined): Row => ({
  key,
  name,
  fullName: name,
  people: Number(total?.personCount ?? 0),
  values: total?.values ?? [],
  counted: total?.maturePersonCounts.map(Number),
})

const columnName = (n: number) => (n === 0 ? t`Start` : `+${n}`)

const peopleHead = () => t({ context: 'how many', message: 'People' })

const peopleText = (count: number) => plural(count, { one: '# person', other: '# people' })

// How narrow the columns can get on paper, with 16 px to a rem: their text by the browser's own ruler, and a little
// more than the padding around it. In a table every digit is as wide as a 0, which also leaves few texts to measure.
const widest = (texts: string[]) =>
  Math.max(0, ...Array.from(new Set(texts.map(text => text.replace(/\d/g, '0'))), labelWidth)) / rootScale()

// In capitals, each with the space of tracking-wider after it.
const headWidth = (head: string) => widest([head.toUpperCase()]) + 0.6 * head.length

const valueWidth = (head: string, texts: string[]) => Math.max(headWidth(head) + 16, widest(texts) + 19)

const nameWidth = (rows: Row[], properties: string[]) => {
  // Cut at max-w-34, and a letter of a font for code is 0.6 of its size wide.
  const head = Math.min(136, 7.3 * Math.max(0, ...properties.map(({ length }) => length)))
  const values = widest(rows.flatMap(({ open, name }) => (open === undefined ? [] : name)))
  const others = widest(rows.flatMap(({ open, name }) => (open === undefined ? name : [])))
  // A value's name is cut there too, with its arrow, and the days below it are set in as far.
  const names = values > 0 ? 18 + Math.max(others, Math.min(118, values)) : others
  return Math.max(head, names) + 24
}

// Paper can't be scrolled, so there a column goes where the table's box has no room for it and for those that say more.
// The rows are grids on paper, and each track asks that itself while it's laid out, since Firefox answers a container
// query on paper only after the layout. 100% is the box.
const paperColumns = (
  granularity: Granularity,
  columns: number[],
  rows: Row[],
  cells: (string | undefined)[][],
  properties: string[],
) => {
  const widths = new Map(
    columns.map((n, i) => [
      n,
      valueWidth(
        columnName(n),
        cells.flatMap(row => row[i] ?? []),
      ),
    ]),
  )
  const under = widest(rows.map(row => peopleText(row.people))) + (properties.length > 0 ? 18 : 0) + 24
  const names = Math.max(nameWidth(rows, properties), under)
  const people = Math.max(headWidth(peopleHead()), widest(rows.map(row => formatCount(row.people)))) + 25
  const needed = roomNeeded(granularity, widths)
  const rem = (px: number) => `${px / 16}rem`
  // All of a width where any room is left, down to a thousandth of a px, and none of it elsewhere.
  const where = (left: string, width: string) => `clamp(0px, (${left}) * 1e8, ${width})`
  // As on the screen: in a box narrower than @md the number of people is under the name.
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS length calculation
  const beside = where('100% - 28rem + 1px', rem(people))
  const tracks = [...widths].map(([n, width]) => {
    const room = needed.get(n)
    if (room === undefined) return `minmax(${rem(width)}, 6rem)`
    const left = `100% - ${rem(names + room)} - ${beside}`
    return `minmax(${where(left, rem(width))}, ${where(left, '6rem')})`
  })
  return [rem(names), beside, ...tracks].join(' ')
}

const countedText = (counted: number, people: number) => {
  if (counted >= people) return plural(people, { one: 'From # person', other: 'From # people' })
  const count = formatCount(counted)
  return plural(people, {
    one: `From ${count} of # person. The others started too recently.`,
    other: `From ${count} of # people. The others started too recently.`,
  })
}

type Measured = { aggregation: AggregationType; retentionMeasure: RetentionMeasure | undefined; property: string }

const Title = ({ aggregation, retentionMeasure, property }: Measured) => {
  if (aggregation !== SUM) {
    return retentionMeasures().find(
      choice => choice.aggregation === aggregation && choice.retentionMeasure === retentionMeasure,
    )?.label
  }
  if (retentionMeasure === RetentionMeasure.TOTAL) {
    return (
      <Trans>
        Sum of <span translate="no">{property}</span>
      </Trans>
    )
  }
  return (
    <Trans>
      Sum of <span translate="no">{property}</span> per person
    </Trans>
  )
}

const EventName = ({ kind }: { kind: string | undefined }) =>
  kind ? <span translate="no">{kind}</span> : <Trans>Any event</Trans>

/**
 * The table's box, with one tooltip for all of its values: one in each makes a year by day several times slower to
 * draw. Its state is here, so that pointing doesn't draw the table again.
 */
const PointedValues = ({
  describe,
  children,
}: {
  describe: (row: number, column: number) => ReactNode
  children: ReactNode
}) => {
  const [pointed, setPointed] = useState<{ cell: HTMLElement; row: number; column: number }>()
  const [open, setOpen] = useState(false)
  const text = pointed && describe(pointed.row, pointed.column)

  const onPointerOver = (event: PointerEvent) => {
    // Lifting a finger ends the hover, so a tap would only flash it.
    if (event.pointerType === 'touch') return
    const cell = (event.target as Element).closest<HTMLElement>('[data-column]')
    setOpen(!!cell)
    if (cell) setPointed({ cell, row: Number(cell.dataset.row), column: Number(cell.dataset.column) })
  }

  return (
    <div className="min-h-0 overflow-auto" onPointerOver={onPointerOver} onPointerLeave={() => setOpen(false)}>
      {children}
      <Tooltip.Root open={open && !!text} onOpenChange={setOpen}>
        <Tooltip.Portal>
          <Tooltip.Positioner anchor={pointed?.cell} sideOffset={4} className="isolate z-50">
            <Tooltip.Popup
              data-pug-no-capture
              className="max-w-xs origin-(--transform-origin) rounded-md border border-border/50 bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95"
            >
              {text}
              <Tooltip.Arrow className="size-2.5 translate-y-[calc(-50%-2px)] rotate-45 rounded-[2px] bg-popover data-[side=bottom]:top-1 data-[side=top]:-bottom-2.5" />
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
    </div>
  )
}

const PAPER_ROW = 'print:grid print:break-inside-avoid print:grid-cols-(--paper-columns)'

// How many currencies a line names, and how many it offers a button each.
const NAMED = 4
const OFFERED = 6

const CurrencyLine = ({ codes, onCurrency }: { codes: string[]; onCurrency?: (code: string) => void }) => {
  const list = formatList(codes)
  return (
    <div className="flex shrink-0 gap-1.5 border-b border-border/50 px-3 py-2 text-xs">
      <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0 text-caution" />
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <span className="text-caution">
          {onCurrency || codes.length > NAMED
            ? plural(codes.length, {
                one: 'Amounts in # currency are added up without converting them.',
                other: 'Amounts in # currencies are added up without converting them.',
              })
            : t`Amounts in ${list} are added up without converting them.`}
        </span>
        {onCurrency && codes.length > OFFERED ? (
          <span className="text-muted-foreground">
            <Trans>To see one of them, filter the second event by its currency.</Trans>
          </span>
        ) : null}
        {onCurrency && codes.length <= OFFERED
          ? codes.map(code => (
              <button
                key={code}
                type="button"
                onClick={() => onCurrency(code)}
                className="text-link underline-offset-4 hover:underline print:hidden"
              >
                <Trans>Only {code}</Trans>
              </button>
            ))
          : null}
      </div>
    </div>
  )
}

const ShadeKey = () => (
  <div className="flex items-center gap-1.5 @max-2xl:hidden">
    <span>
      <Trans context="amount">Low</Trans>
    </span>
    {[1, 2, 3, 4, 5, 6, 7].map(shade => (
      <span key={shade} className="h-2 w-3 rounded-xs" style={{ backgroundColor: `var(--heat-${shade})` }} />
    ))}
    <span>
      <Trans context="amount">High</Trans>
    </span>
  </div>
)

const RowName = ({ row, onToggle }: { row: Row; onToggle: () => void }) => {
  const name = (
    <span translate={row.theirs ? 'no' : undefined} title={row.name} className="truncate">
      {row.name}
    </span>
  )
  if (row.open === undefined) return <div className={cn('flex', row.indented && 'pl-4.5')}>{name}</div>
  return (
    <button
      type="button"
      aria-expanded={row.open}
      onClick={onToggle}
      className="group/name flex max-w-full items-center gap-1.5 text-left"
    >
      <ChevronRight
        aria-hidden
        className={cn('size-3 shrink-0 text-faint group-hover/name:text-foreground', row.open && 'rotate-90')}
      />
      {name}
    </button>
  )
}

/**
 * What people have done since their first event, per person or in total. For who came back, see RetentionCohort.
 * `spec` is the one the answer was asked with. The box around it has to be a `@container`: one in here would cut off
 * the exported picture in Safari before 18.4.
 */
export const RetentionTotals = ({
  result,
  spec,
  granularity,
  timeZone,
  compact = false,
  onCurrency,
}: {
  result: RetentionResult
  spec: InsightQuerySpec
  granularity: Granularity
  timeZone: string
  // In a tile, where the lines that are always true stay out.
  compact?: boolean
  // Offers to look at one currency alone, where the second event can be filtered.
  onCurrency?: (code: string) => void
}) => {
  const titleId = useId()
  const [opened, setOpened] = useState<string[]>([])

  const { overall, series, currencyCodes } = result
  const words = WORDS[granularity] ?? BY_DAY
  const properties = spec.breakdowns.map(({ property }) => property)
  const split = properties.length > 0
  const [firstEvent, secondEvent] = spec.events
  const measure = secondEvent?.aggregation || TOTAL
  const retentionMeasure = totalsMeasure(spec)
  const inTotal = retentionMeasure === RetentionMeasure.TOTAL
  const added = secondEvent?.aggregationProperty ?? ''
  const isMoney = measure === SUM && holdsMoney(added)
  const currency = isMoney && currencyCodes.length === 1 ? currencyCodes[0] : undefined
  // Also where the name doesn't say: yen and dollars added up without a word would be the worse mistake.
  const mixed = currencyCodes.length > 1 && isMoney !== false
  const skipped = Number(result.skippedEventCount)
  const remarks: string[] = []
  // Not said of a share, whose name says it, nor of a total, where such people change nothing.
  if (!compact && !inTotal && measure !== UNIQUE_USERS)
    remarks.push(t`People who never did the second event count too.`)
  if (!compact && isMoney && currencyCodes.length > 0) remarks.push(t`Refunds aren't taken off.`)

  const rows = [totalRow('all', split ? t({ context: 'everybody', message: 'All' }) : i18n._(words.all), overall)]
  for (const { breakdown, overall: total, cohorts } of series) {
    if (!split) {
      rows.push(...dayRows(cohorts, granularity, timeZone))
      continue
    }
    // In the head's order. The server sorts them by name.
    const values = properties.map(property => [property, breakdown[property]])
    const key = JSON.stringify(values)
    const open = opened.includes(key)
    const theirs = Object.values(breakdown).some(value => value && value !== '$others')
    const row = { ...totalRow(key, breakdownLabel(Object.fromEntries(values), ''), total), theirs, open }
    rows.push(row)
    if (open) rows.push(...dayRows(cohorts, granularity, timeZone, row))
  }

  const print = (value: number, room: Room, total = inTotal) => {
    if (measure === SUM) return formatAmount(value, currency, room)
    // Worked out from a value per person, a count has decimals that say nothing.
    if (total) return room === 'full' ? formatCount(Math.round(value)) : compactNumber(value)
    if (measure === UNIQUE_USERS) return room === 'full' ? formatShare(value) : shareInCell(value)
    return formatTimes(value, room)
  }

  const columns = totalsColumns(granularity, overall?.values.length ?? 0)
  const cells = rows.map(({ values }) => columns.map(n => (n < values.length ? print(values[n], 'short') : undefined)))
  const drawn = (row: { values: number[] } | undefined) => columns.flatMap(n => row?.values[n] ?? [])
  const totals = series.map(value => value.overall)
  const days = series.flatMap(({ cohorts }) => cohorts)
  const top = shadeTop((split ? totals : days).map(drawn))
  // In total a day is a part of its value's row, and would be pale beside it whatever it holds.
  const dayTop = split && inTotal ? shadeTop(days.map(drawn)) : top
  const falls = totalsFall([overall, ...totals].map(drawn))

  const shadeStyle = (row: Row, at: number, n: number) => {
    // In total the first row adds up those below it, so it has nothing to be compared with.
    if (inTotal && at === 0) return undefined
    return heatStyle(shadeOf(row.values[n], row.indented ? dayTop : top))
  }

  const toggle = (key: string) =>
    setOpened(keys => (keys.includes(key) ? keys.filter(other => other !== key) : [...keys, key]))

  // The number behind a colon, or a language would have to decline "times" by 1.1 and 2.6.
  const valueText = (value: number, total: boolean) => {
    const amount = print(value, 'full', total)
    if (measure === SUM) return total ? t`Sum: ${amount}` : t`Sum per person: ${amount}`
    if (measure === UNIQUE_USERS) return total ? t`Number of people: ${amount}` : t`Share of people: ${amount}`
    return total ? t`Total events: ${amount}` : t`Times per person: ${amount}`
  }

  // From a value per person to the one in total, and back. A share is of 100.
  const otherWay = (value: number, people: number) => {
    const each = measure === UNIQUE_USERS ? people / 100 : people
    return inTotal ? value / each : value * each
  }

  const describe = (at: number, n: number) => {
    const row = rows[at]
    const value = row?.values[n]
    if (value === undefined) return null
    const counted = row.counted?.[n] ?? row.people
    return (
      <div className="space-y-0.5">
        <p translate={row.theirs ? 'no' : undefined} className="text-muted-foreground wrap-anywhere">
          {`${row.fullName} · ${columnName(n)}`}
        </p>
        <p className="tabular-nums">{valueText(value, inTotal)}</p>
        <p className="tabular-nums">{valueText(otherWay(value, counted), !inTotal)}</p>
        <p className="text-muted-foreground">{countedText(counted, row.people)}</p>
      </div>
    )
  }

  const first = <EventName kind={firstEvent?.event?.kind} />
  const second = <EventName kind={secondEvent?.event?.kind} />

  return (
    <div className="flex max-h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 border-b border-border bg-muted/15 px-3 py-2 text-xs text-muted-foreground">
        <p id={titleId} className="text-foreground wrap-anywhere">
          <Title aggregation={measure} retentionMeasure={retentionMeasure} property={added} />
        </p>
        <div className="flex min-w-0 items-center gap-4">
          <p className="wrap-anywhere">
            <Trans>
              {first}, then {second}
            </Trans>
          </p>
          {top > 0 ? <ShadeKey /> : null}
        </div>
      </div>
      {mixed ? <CurrencyLine codes={currencyCodes} onCurrency={onCurrency} /> : null}
      <PointedValues describe={describe}>
        <div className="min-w-min print:min-w-0">
          <table
            aria-labelledby={titleId}
            className="w-full text-xs print:table-fixed"
            style={{ '--paper-columns': paperColumns(granularity, columns, rows, cells, properties) } as CSSProperties}
          >
            <thead>
              <tr
                className={cn(
                  'border-b border-border bg-muted/20 text-right tracking-wider text-muted-foreground uppercase',
                  PAPER_ROW,
                )}
              >
                <th
                  className={cn(
                    'sticky left-0 z-10 w-26 min-w-26 bg-background px-3 py-2 text-left font-medium @md:w-28 @md:min-w-28 print:w-auto print:min-w-0',
                    split && '@md:w-40',
                  )}
                >
                  {split ? (
                    <span translate="no" className="font-mono font-normal tracking-normal normal-case">
                      {properties.map((property, i) => (
                        <Fragment key={property}>
                          {i > 0 ? ' / ' : null}
                          <span title={property} className="inline-block max-w-34 truncate align-bottom">
                            {property}
                          </span>
                        </Fragment>
                      ))}
                    </span>
                  ) : (
                    i18n._(words.head)
                  )}
                </th>
                {/* No wider than its numbers: what a few columns leave free belongs at the end, after the last value. */}
                <th className="w-px border-r border-border/60 font-medium whitespace-nowrap @max-md:hidden print:block print:w-auto print:overflow-hidden">
                  <div className="px-3 py-2">{peopleHead()}</div>
                </th>
                {columns.map(n => (
                  <th key={n} className="w-24 min-w-15 font-medium print:w-auto print:min-w-0 print:overflow-hidden">
                    <div className="p-2">{columnName(n)}</div>
                  </th>
                ))}
                <th aria-hidden className="print:hidden" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, at) => (
                <tr key={row.key} className={cn(at === 0 && 'border-b border-border', PAPER_ROW)}>
                  <th
                    scope="row"
                    className={cn(
                      'sticky left-0 z-10 bg-background px-3 py-1 text-left font-normal whitespace-nowrap print:content-center',
                      row.indented ? 'text-muted-foreground' : 'text-foreground',
                    )}
                  >
                    {/* The customer's names can be long. A date has to show its year. */}
                    <div className={cn(row.open !== undefined && 'max-w-34')}>
                      <RowName row={row} onToggle={() => toggle(row.key)} />
                      <span
                        className={cn(
                          'block text-muted-foreground tabular-nums @md:hidden',
                          (row.indented || row.open !== undefined) && 'pl-4.5',
                        )}
                      >
                        {peopleText(row.people)}
                      </span>
                    </div>
                  </th>
                  <td className="border-r border-border/60 text-right text-muted-foreground tabular-nums @max-md:hidden print:block print:content-center print:overflow-hidden">
                    <div className="px-3">{formatCount(row.people)}</div>
                  </td>
                  {row.values.length === 0 ? (
                    <td colSpan={columns.length} className="p-px print:col-start-3 print:-col-end-1">
                      <div className="flex h-10 items-center px-2 text-muted-foreground @md:h-7">
                        <Trans>Not over yet</Trans>
                      </div>
                    </td>
                  ) : (
                    columns.map((n, i) => (
                      <td key={n} className="print:overflow-hidden">
                        {cells[at][i] !== undefined ? (
                          <div
                            data-row={at}
                            data-column={n}
                            className="m-px flex h-10 items-center justify-end rounded-[4px] px-2 tabular-nums @md:h-7"
                            style={shadeStyle(row, at, n)}
                          >
                            {cells[at][i]}
                          </div>
                        ) : null}
                      </td>
                    ))
                  )}
                  <td aria-hidden className="print:hidden" />
                </tr>
              ))}
            </tbody>
          </table>
          {falls || skipped > 0 || remarks.length > 0 ? (
            // Less the 10px of a scrollbar down the side, or the notes alone would have the table scroll sideways.
            <div className="sticky left-0 w-[calc(100cqi-10px)] space-y-1 px-3 pt-3 text-xs text-muted-foreground">
              {falls ? <p>{i18n._(words.fall)}</p> : null}
              {skipped > 0 ? (
                <p>
                  {plural(skipped, {
                    one: "# event isn't counted: it has no number to add up.",
                    other: "# events aren't counted: they have no number to add up.",
                  })}
                </p>
              ) : null}
              {remarks.length > 0 ? <p>{remarks.join(sentenceGap())}</p> : null}
            </div>
          ) : null}
        </div>
      </PointedValues>
    </div>
  )
}
