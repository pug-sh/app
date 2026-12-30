import { Tooltip } from '@base-ui/react/tooltip'
import type { MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { ChevronRight } from 'lucide-react'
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
import { heatShadesAtom } from '@/data/theme.atoms'
import { compactNumber } from '@/lib/format'
import { formatCount, formatShare, sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { retentionMeasures } from '../constants'
import { breakdownLabel, isOthersBreakdown } from '../helpers'
import { likelyShare } from '../likely-range'
import { groupsDiffer } from '../real-or-chance'
import { rangeName } from '../retention-days'
import {
  columnOrder,
  hasSpend,
  holdsMoney,
  roomNeeded,
  rowHead,
  shadeOf,
  shadeTop,
  shareTop,
  startIsReturn,
  totalsColumns,
  totalsFall,
  totalsMeasure,
} from '../retention-totals'
import { formatAmount, formatTimes, type Room, shareInCell } from '../value-format'
import { fmtDay, formatRowDay, formatTooltipDate, labelWidth, rootScale } from './helpers'
import { CurrencyLine, SpendCautions } from './retention-cautions'
import { ShadeKey } from './shade-key'

const { UNIQUE_USERS, SUM, TOTAL } = AggregationType

type Words = Record<'all' | 'orLater', MessageDescriptor> &
  // Why a total goes down where it shouldn't, and up where that is as odd.
  Record<'fall' | 'rise', MessageDescriptor>

const BY_DAY: Words = {
  all: msg`All days`,
  orLater: msg`Came back that day or later`,
  fall: msg`Totals can fall, since a column counts only the days that are old enough for it.`,
  rise: msg`Totals can rise, since a column counts only the days that are old enough for it.`,
}

const WORDS: Partial<Record<Granularity, Words>> = {
  [Granularity.HOUR]: {
    all: msg`All hours`,
    orLater: msg`Came back that hour or later`,
    fall: msg`Totals can fall, since a column counts only the hours that are old enough for it.`,
    rise: msg`Totals can rise, since a column counts only the hours that are old enough for it.`,
  },
  [Granularity.WEEK]: {
    all: msg`All weeks`,
    orLater: msg`Came back that week or later`,
    fall: msg`Totals can fall, since a column counts only the weeks that are old enough for it.`,
    rise: msg`Totals can rise, since a column counts only the weeks that are old enough for it.`,
  },
  [Granularity.MONTH]: {
    all: msg`All months`,
    orLater: msg`Came back that month or later`,
    fall: msg`Totals can fall, since a column counts only the months that are old enough for it.`,
    rise: msg`Totals can rise, since a column counts only the months that are old enough for it.`,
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
  // What their sum is divided by, where that is another event's.
  spend: number
  values: number[]
  // Of a total: how many people each value is over, and how much spend.
  counted?: number[]
  spends?: number[]
  // How many had done the second event, for a value over those alone.
  did: number[]
  // The values of the split beyond those the server lists, in one.
  isRest?: boolean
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
      spend: cohort.spend,
      values: cohort.values,
      did: cohort.convertedPersonCounts.map(Number),
      indented: !!under,
    }
  })

const totalRow = (key: string, name: string, total: RetentionOverall | undefined): Row => ({
  key,
  name,
  fullName: name,
  people: Number(total?.personCount ?? 0),
  spend: total?.spend ?? 0,
  values: total?.values ?? [],
  counted: total?.maturePersonCounts.map(Number),
  spends: total?.matureSpends,
  did: total?.convertedPersonCounts.map(Number) ?? [],
})

// What stands between a row's name and its values: in columns, or under the name where the box is narrow.
type Beside = { head: string; inColumn: (row: Row) => string; underName: (row: Row) => string }

const besideColumns = (spend: { currency: string | undefined } | undefined): Beside[] => {
  const people = {
    head: t({ context: 'how many', message: 'People' }),
    inColumn: (row: Row) => formatCount(row.people),
    underName: (row: Row) => plural(row.people, { one: '# person', other: '# people' }),
  }
  if (!spend) return [people]
  const spent = {
    head: t`Divided by`,
    inColumn: (row: Row) => formatAmount(row.spend, spend.currency, 'full'),
    underName: (row: Row) => formatAmount(row.spend, spend.currency, 'short'),
  }
  return [people, spent]
}

const underName = (beside: Beside[], row: Row) => beside.map(column => column.underName(row)).join(' · ')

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
  order: number[],
  heads: ReadonlyMap<number, string>,
  rows: Row[],
  cells: (string | undefined)[][],
  properties: string[],
  beside: Beside[],
) => {
  const widths = new Map(
    Array.from(heads, ([n, head], i) => [
      n,
      valueWidth(
        head,
        cells.flatMap(row => row[i] ?? []),
      ),
    ]),
  )
  const under = widest(rows.map(row => underName(beside, row))) + (properties.length > 0 ? 18 : 0) + 24
  const names = Math.max(nameWidth(rows, properties), under)
  const besideWidths = beside.map(({ head, inColumn }) => Math.max(headWidth(head), widest(rows.map(inColumn))) + 25)
  // A range that isn't over for anybody has no number, and gives its room to those that have.
  const last = [...widths.keys()].findLast((_, i) => cells.some(row => row[i] !== undefined))
  const needed = roomNeeded(order, widths, last)
  const rem = (px: number) => `${px / 16}rem`
  // All of a width where any room is left, down to a thousandth of a px, and none of it elsewhere.
  const where = (left: string, width: string) => `clamp(0px, (${left}) * 1e8, ${width})`
  // As on the screen: in a box narrower than @md they are under the name.
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS length calculation
  const besideTracks = besideWidths.map(width => where('100% - 28rem + 1px', rem(width)))
  const tracks = [...widths].map(([n, width]) => {
    const room = needed.get(n)
    if (room === undefined) return `minmax(${rem(width)}, 6rem)`
    const left = ['100%', rem(names + room), ...besideTracks].join(' - ')
    return `minmax(${where(left, rem(width))}, ${where(left, '6rem')})`
  })
  return [rem(names), ...besideTracks, ...tracks].join(' ')
}

const countedText = (counted: number, people: number, ofSpend: boolean) => {
  if (counted >= people) return plural(people, { one: 'From # person', other: 'From # people' })
  const count = formatCount(counted)
  if (ofSpend) {
    return plural(people, {
      one: `From ${count} of # person. The others started too recently, or there was nothing to divide by.`,
      other: `From ${count} of # people. The others started too recently, or there was nothing to divide by.`,
    })
  }
  return plural(people, {
    one: `From ${count} of # person. The others started too recently.`,
    other: `From ${count} of # people. The others started too recently.`,
  })
}

const didText = (did: number, counted: number, people: number, byRange: boolean) => {
  const count = formatCount(did)
  const text = byRange
    ? plural(counted, {
        one: `${count} of # person did it in that time.`,
        other: `${count} of # people did it in that time.`,
      })
    : plural(counted, {
        one: `${count} of # person had done it.`,
        other: `${count} of # people had done it.`,
      })
  const later = people - counted
  if (later <= 0) return text
  return [text, plural(later, { one: '# more started too recently.', other: '# more started too recently.' })].join(
    sentenceGap(),
  )
}

type Measured = {
  aggregation: AggregationType
  retentionMeasure: RetentionMeasure | undefined
  property: string
  dividedBy: string | undefined
  byRange: boolean
}

const Title = ({ aggregation, retentionMeasure, property, dividedBy, byRange }: Measured) => {
  // On its own days alone, not so far.
  if (byRange && aggregation === UNIQUE_USERS && retentionMeasure === RetentionMeasure.PER_PERSON) {
    return <Trans>Share of people</Trans>
  }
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
  if (retentionMeasure === RetentionMeasure.RETURN_ON_SPEND) {
    const event = <EventName kind={dividedBy} />
    return (
      <Trans>
        Sum of <span translate="no">{property}</span> divided by {event}
      </Trans>
    )
  }
  if (retentionMeasure === RetentionMeasure.PER_CONVERTED_PERSON) {
    return (
      <Trans>
        Sum of <span translate="no">{property}</span> per person who did it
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
 * What people have done since their first event, with values by position (see hasValues). For who came back in each
 * bucket, see RetentionCohort.
 * `spec` is the one the answer was asked with. The box around it has to be a `@container`: one in here would cut off
 * the exported picture in Safari before 18.4.
 */
export const RetentionTotals = ({
  result,
  spec,
  granularity,
  timeZone,
  compact = false,
  spendHas,
  readOnly,
  onCurrency,
  onFilterSpend,
}: {
  result: RetentionResult
  spec: InsightQuerySpec
  granularity: Granularity
  timeZone: string
  // In a tile, where the lines that are always true stay out.
  compact?: boolean
  spendHas?: readonly string[]
  readOnly?: boolean
  // Offers to look at one currency alone, where the second event can be filtered.
  onCurrency?: (code: string) => void
  onFilterSpend?: () => void
}) => {
  const titleId = useId()
  const [opened, setOpened] = useState<string[]>([])
  const shades = useAtomValue(heatShadesAtom)

  const { overall, series, currencyCodes } = result
  const words = WORDS[granularity] ?? BY_DAY
  const properties = spec.breakdowns.map(({ property }) => property)
  const split = properties.length > 0
  const [firstEvent, secondEvent] = spec.events
  const retentionMeasure = totalsMeasure(spec)
  // What adds nothing up says who came back, as a share of the people.
  const cameBack = !retentionMeasure
  const orLater = spec.retentionMeasure === RetentionMeasure.CAME_BACK_ON_OR_AFTER
  const ranges = spec.retentionDayRanges
  const byRange = ranges.length > 0
  const measure = cameBack ? UNIQUE_USERS : secondEvent?.aggregation || TOTAL
  const inTotal = retentionMeasure === RetentionMeasure.TOTAL
  const ofSpend = retentionMeasure === RetentionMeasure.RETURN_ON_SPEND
  // Over those who had done the second event by then.
  const perDoer = retentionMeasure === RetentionMeasure.PER_CONVERTED_PERSON
  const added = secondEvent?.aggregationProperty ?? ''
  const isMoney = measure === SUM && holdsMoney(added)
  const currency = isMoney && currencyCodes.length === 1 ? currencyCodes[0] : undefined
  const spendCodes = result.spendCurrencyCodes
  const spendIsMoney = holdsMoney(spec.retentionSpend?.amountProperty ?? '')
  const spendCurrency = spendIsMoney && spendCodes.length === 1 ? spendCodes[0] : undefined
  // Also where the name doesn't say: yen and dollars added up without a word would be the worse mistake.
  const mixed = currencyCodes.length > 1 && isMoney !== false
  const skipped = Number(result.skippedEventCount)
  const skippedSpend = Number(result.skippedSpendEventCount)
  const choosesPeople = split || [...spec.filterGroups, firstEvent?.event].some(group => group?.filters.length)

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
    const isRest = isOthersBreakdown(breakdown)
    const row = { ...totalRow(key, breakdownLabel(Object.fromEntries(values), ''), total), theirs, isRest, open }
    rows.push(row)
    if (open) rows.push(...dayRows(cohorts, granularity, timeZone, row))
  }

  const print = (value: number, room: Room, total = inTotal) => {
    if (ofSpend) return room === 'full' ? formatShare(value) : shareInCell(value)
    if (measure === SUM) return formatAmount(value, currency, room)
    // Worked out from a value per person, a count has decimals that say nothing.
    if (total) return room === 'full' ? formatCount(Math.round(value)) : compactNumber(value)
    if (measure === UNIQUE_USERS) return room === 'full' ? formatShare(value) : shareInCell(value)
    return formatTimes(value, room)
  }

  const beside = besideColumns(ofSpend ? { currency: spendCurrency } : undefined)
  const order = byRange ? ranges.map((_, i) => i) : columnOrder(granularity)
  // Somebody chose the ranges, so each has its column, also while it isn't over for anybody.
  const columns = byRange ? order : totalsColumns(granularity, overall?.values.length ?? 0)
  const nameOf = (n: number) => {
    if (byRange) return rangeName(ranges[n])
    return n === 0 ? t`Start` : `+${n}`
  }
  const atStart = (n: number) => (byRange ? ranges[n].firstDay : n) === 0
  const heads = new Map(columns.map(n => [n, nameOf(n)]))
  const cells = rows.map(({ values, did }) =>
    columns.map(n => {
      if (n >= values.length) return undefined
      return did[n] === 0 ? '–' : print(values[n], 'short')
    }),
  )
  const shown = (values: number[] = []) => columns.flatMap(n => values[n] ?? [])
  const drawn = (row: { values: number[] } | undefined) => shown(row?.values)
  const totals = [overall, ...series.map(value => value.overall)]
  const days = series.flatMap(({ cohorts }) => cohorts)
  const compared = rows.slice(1).filter(({ indented }) => !indented)
  const shares = compared.flatMap(({ values, counted, people }) =>
    columns
      .filter(n => n < values.length)
      .map(n => ({
        share: values[n],
        people: counted?.[n] ?? people,
        atStart: atStart(n),
      })),
  )
  const top = cameBack ? shareTop(shares) : shadeTop(compared.map(drawn))
  // In total a day is a part of its value's row, and would be pale beside it whatever it holds.
  const dayTop = split && inTotal ? shadeTop(days.map(drawn)) : top
  // Who came back, or did something on some days alone, can be fewer than before.
  const falls =
    !cameBack &&
    !byRange &&
    totalsFall(
      totals.map(drawn),
      totals.map(total => shown(total?.convertedPersonCounts.map(Number))),
    )
  const rises = orLater && totalsFall(totals.map(total => drawn(total).toReversed()))

  const remarks: string[] = []
  if (!compact && ofSpend && !choosesPeople)
    remarks.push(
      t`Everybody who did the first event counts. If the event you divide by is about only some of them, filter the first event or add a breakdown.`,
    )
  // Not said of a share, whose name says it, nor of a total, where such people change nothing.
  if (!compact && !ofSpend && !perDoer && !inTotal && measure !== UNIQUE_USERS)
    remarks.push(t`People who never did the second event count too.`)
  if (perDoer && !byRange && (!compact || totalsFall(rows.map(drawn))))
    remarks.push(t`People count once they have done the second event, so a number falls when somebody joins with less.`)
  if (!compact && isMoney && currencyCodes.length > 0) remarks.push(t`Refunds aren't taken off.`)
  if (!compact && orLater)
    remarks.push(
      t`What people do today counts too, so these numbers can still rise.`,
      t`Older rows have had longer to come back.`,
    )

  const shadeStyle = (row: Row, at: number, n: number) => {
    // In total the first row adds up those below it, so it has nothing to be compared with.
    if (row.did[n] === 0 || (inTotal && at === 0)) return undefined
    return shades[shadeOf(row.values[n], row.indented ? dayTop : top)]
  }

  const toggle = (key: string) =>
    setOpened(keys => (keys.includes(key) ? keys.filter(other => other !== key) : [...keys, key]))

  // The number behind a colon, or a language would have to decline "times" by 1.1 and 2.6.
  const title = orLater ? i18n._(words.orLater) : t`Came back`
  const valueText = (value: number, total: boolean) => {
    const amount = print(value, 'full', total)
    if (cameBack && !total) return t`${title}: ${amount}`
    if (measure === UNIQUE_USERS) return total ? t`Number of people: ${amount}` : t`Share of people: ${amount}`
    if (total) return measure === SUM ? t`Sum: ${amount}` : t`Total events: ${amount}`
    if (perDoer) {
      return measure === SUM ? t`Sum per person who did it: ${amount}` : t`Times per person who did it: ${amount}`
    }
    return measure === SUM ? t`Sum per person: ${amount}` : t`Times per person: ${amount}`
  }

  // From a value per person to the one in total, and back. A share is of 100.
  const otherWay = (value: number, people: number) => {
    const each = measure === UNIQUE_USERS ? people / 100 : people
    return inTotal ? value / each : value * each
  }

  const dividedLines = (value: number, spend: number) => {
    const share = print(value, 'full')
    const amount = formatAmount((value * spend) / 100, currency, 'full')
    const divisor = formatAmount(spend, spendCurrency, 'full')
    return [t`Sum divided by another event: ${share}`, t`${amount} divided by ${divisor}`]
  }

  // Whether a split's share of people is its own. A sum has no such answer: a few people can have most of it.
  const comparedText = (row: Row, n: number) => {
    if (!split || measure !== UNIQUE_USERS) return undefined
    const groups = compared.map(({ values, counted, people, isRest }) => {
      if (n >= values.length) return { people: 0, did: 0 }
      const over = counted?.[n] ?? people
      return { people: over, did: Math.round(inTotal ? values[n] : otherWay(values[n], over)), isRest }
    })
    const word = groupsDiffer(groups, columns.length)[compared.indexOf(row)]
    if (!word) return undefined
    return word === 'real' ? t`Compared with the others: likely real` : t`Compared with the others: could be chance`
  }

  const describe = (at: number, n: number) => {
    const row = rows[at]
    const value = row?.values[n]
    if (value === undefined) return null
    const counted = row.counted?.[n] ?? row.people
    const did = row.did[n]
    const other = otherWay(value, did ?? counted)
    let lines = [valueText(value, inTotal), valueText(other, !inTotal)]
    if (ofSpend) lines = dividedLines(value, row.spends?.[n] ?? row.spend)
    if (did === 0) lines = []
    const againstOthers = comparedText(row, n)
    const certain = atStart(n) && startIsReturn(spec)
    // Of a share of people alone, and under it: in total that is the second line.
    const likely = measure === UNIQUE_USERS ? likelyShare(inTotal ? other : value, counted, certain) : undefined
    const shareAt = inTotal ? 1 : 0
    return (
      <div className="space-y-0.5">
        <p translate={row.theirs ? 'no' : undefined} className="text-muted-foreground wrap-anywhere">
          {`${row.fullName} · ${heads.get(n)}`}
        </p>
        {lines.map((line, i) => (
          <Fragment key={line}>
            <p className="tabular-nums">{line}</p>
            {likely && i === shareAt ? <p className="text-muted-foreground tabular-nums">{likely}</p> : null}
          </Fragment>
        ))}
        {againstOthers && <p>{againstOthers}</p>}
        <p className="text-muted-foreground">
          {did === undefined ? countedText(counted, row.people, ofSpend) : didText(did, counted, row.people, byRange)}
        </p>
      </div>
    )
  }

  const first = <EventName kind={firstEvent?.event?.kind} />
  const second = <EventName kind={(secondEvent ?? firstEvent)?.event?.kind} />

  return (
    <div className="flex max-h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 border-b border-border bg-muted/15 px-3 py-2 text-xs text-muted-foreground">
        <p id={titleId} className="text-foreground wrap-anywhere">
          {cameBack ? (
            title
          ) : (
            <Title
              aggregation={measure}
              retentionMeasure={retentionMeasure}
              property={added}
              dividedBy={spec.retentionSpend?.event?.kind}
              byRange={byRange}
            />
          )}
        </p>
        <div className="flex min-w-0 items-center gap-4">
          <p className="wrap-anywhere">
            <Trans>
              {first}, then {second}
            </Trans>
          </p>
          {top > 0 ? <ShadeKey className="@max-2xl:hidden" /> : null}
        </div>
      </div>
      {ofSpend ? (
        <SpendCautions
          result={result}
          spec={spec}
          spendHas={spendHas}
          readOnly={readOnly}
          onCurrency={onCurrency}
          onFilterSpend={onFilterSpend}
        />
      ) : null}
      {mixed && !ofSpend ? <CurrencyLine codes={currencyCodes} onCurrency={onCurrency} /> : null}
      <PointedValues describe={describe}>
        <div className="min-w-min print:min-w-0">
          <table
            aria-labelledby={titleId}
            className="w-full text-xs print:table-fixed"
            style={
              {
                '--paper-columns': paperColumns(order, heads, rows, cells, properties, beside),
              } as CSSProperties
            }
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
                    rowHead(granularity)
                  )}
                </th>
                {/* No wider than its numbers: what a few columns leave free belongs at the end, after the last value. */}
                {beside.map(({ head }, i) => (
                  <th
                    key={head}
                    className={cn(
                      'w-px font-medium whitespace-nowrap @max-md:hidden print:block print:w-auto print:overflow-hidden',
                      i === beside.length - 1 && 'border-r border-border/60',
                    )}
                  >
                    <div className="px-3 py-2">{head}</div>
                  </th>
                ))}
                {columns.map(n => (
                  <th key={n} className="w-24 min-w-15 font-medium print:w-auto print:min-w-0 print:overflow-hidden">
                    <div className="p-2 whitespace-nowrap">{heads.get(n)}</div>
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
                    </div>
                    <span
                      className={cn(
                        'block text-muted-foreground tabular-nums @md:hidden',
                        (row.indented || row.open !== undefined) && 'pl-4.5',
                      )}
                    >
                      {underName(beside, row)}
                    </span>
                  </th>
                  {beside.map(({ head, inColumn }, i) => (
                    <td
                      key={head}
                      className={cn(
                        'text-right text-muted-foreground tabular-nums @max-md:hidden print:block print:content-center print:overflow-hidden',
                        i === beside.length - 1 && 'border-r border-border/60',
                      )}
                    >
                      <div className="px-3">{inColumn(row)}</div>
                    </td>
                  ))}
                  {row.values.length === 0 ? (
                    <td
                      colSpan={columns.length}
                      className={cn(
                        'p-px print:-col-end-1',
                        beside.length > 1 ? 'print:col-start-4' : 'print:col-start-3',
                      )}
                    >
                      <div className="flex h-10 items-center px-2 text-muted-foreground @md:h-7">
                        {ofSpend && !hasSpend(row.spend) ? (
                          <Trans>Nothing to divide by</Trans>
                        ) : (
                          <Trans>Not over yet</Trans>
                        )}
                      </div>
                    </td>
                  ) : (
                    columns.map((n, i) => (
                      <td key={n} className="print:overflow-hidden">
                        {cells[at][i] !== undefined ? (
                          <div
                            data-row={at}
                            data-column={n}
                            className={cn(
                              'm-px flex h-10 items-center justify-end rounded-[4px] px-2 tabular-nums @md:h-7',
                              row.did[n] === 0 && 'text-muted-foreground',
                            )}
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
          {falls || rises || skipped > 0 || skippedSpend > 0 || remarks.length > 0 ? (
            // Less the 10px of a scrollbar down the side, or the notes alone would have the table scroll sideways.
            <div className="sticky left-0 w-[calc(100cqi-10px)] space-y-1 px-3 pt-3 text-xs text-muted-foreground">
              {falls ? <p>{i18n._(words.fall)}</p> : null}
              {rises ? <p>{i18n._(words.rise)}</p> : null}
              {skipped > 0 ? (
                <p>
                  {plural(skipped, {
                    one: "# event isn't counted: it has no number to add up.",
                    other: "# events aren't counted: they have no number to add up.",
                  })}
                </p>
              ) : null}
              {skippedSpend > 0 ? (
                <p>
                  {plural(skippedSpend, {
                    one: "# event to divide by isn't counted: it has no number to add up.",
                    other: "# events to divide by aren't counted: they have no number to add up.",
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
