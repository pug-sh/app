import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Check } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { SentName } from '@/components/sent-name'
import { Button } from '@/components/ui/button'
import { useNow } from '@/hooks/use-relative-time'
import { fmtChipRange } from '@/lib/date-presets'
import { fadedSeriesColor } from '@/lib/event-colors'
import { formatCount, formatRate, formatWholeSpan } from '@/lib/intl'
import { nextZoneBucket } from '@/lib/timezone'
import { cn } from '@/lib/utils'
import { type Goal, RATE_FORMAT } from '../analysis'
import { durationSeconds } from '../funnel-options'
import {
  compareRates,
  FEWEST_PEOPLE,
  firstShown,
  hasRate,
  isQuiet,
  likelyBand,
  type OverTime,
  peopleABucket,
  type RateLine,
  type RatesBefore,
  rateFigures,
  ratesOf,
  rateTrend,
  waysToFinal,
} from '../funnel-points'
import { hasBreakdown } from '../helpers'
import {
  averageText,
  finalText,
  firstFinalText,
  giveText,
  noLineText,
  noneFinalText,
  quietText,
  showText,
} from '../over-time-words'
import { growthFigure } from '../trend'
import type { ChartHover } from './common'
import { type ChartFigures, Figures } from './figures'
import { uniqueStepLabels } from './funnel-chart'
import { LineChart } from './line-chart'
import type { EndCaption } from './still-counting'
import { wordedChange } from './summary-stats'

/** What can be changed beside the chart, so that a bucket is final. */
type Help = { onLimit: (seconds: number) => void; onRange: (range: TimeRange) => void }

type Shared = { overTime: OverTime; granularity: Granularity; timeZone: string }

const NoneFinal = ({
  overTime,
  granularity,
  timeZone,
  compact,
  help,
}: Shared & { compact: boolean; help: Help | undefined }) => {
  const now = useNow()
  const first = overTime.open?.endOf(0)
  const { seconds, range } = help ? waysToFinal(overTime, granularity, timeZone) : {}
  return (
    // As high as the figures that come in its place.
    <div className={cn('flex flex-wrap items-center justify-between gap-x-6 gap-y-2', !compact && 'mb-2 min-h-15.5')}>
      <div className="space-y-0.5">
        <p className="text-sm font-medium">
          {noneFinalText(formatWholeSpan(durationSeconds(overTime.limit) ?? 0), granularity)}
        </p>
        {first && first.getTime() > now ? (
          <p className="text-xs text-muted-foreground">{firstFinalText(first, timeZone)}</p>
        ) : null}
      </div>
      {range || seconds ? (
        <div className="flex flex-wrap gap-2">
          {range ? (
            <Button size="sm" variant="outline" onClick={() => help?.onRange(range)}>
              {showText(range)}
            </Button>
          ) : null}
          {seconds ? (
            <Button size="sm" variant="outline" onClick={() => help?.onLimit(seconds)}>
              {giveText(formatWholeSpan(seconds))}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

const changeOf = ({ is, was, word }: RatesBefore) => {
  if (Number.isNaN(is) || Number.isNaN(was)) return undefined
  const [now, before] = [is, was].map(formatRate)
  if (now === before) return { label: t`before`, value: before }
  return {
    label: is > was ? t`up from` : t`down from`,
    value: wordedChange(before, word),
    hint: word && t`Judged by how much the weeks in each period differ anyway`,
  }
}

const PartRow = ({
  line,
  final,
  granularity,
  ofPeople,
  isShown,
  onToggle,
}: {
  line: RateLine
  final: number
  granularity: Granularity
  ofPeople: boolean
  isShown: boolean
  onToggle: () => void
}) => {
  const { started, converted, rate } = rateFigures(line, final)
  const usual = peopleABucket(line, final)
  let note: string | undefined
  if (usual < FEWEST_PEOPLE) note = ofPeople ? t`too few people for a line` : t`too few for a line`
  else if (isQuiet(line, final)) note = quietText(Math.round(usual), granularity, ofPeople)
  return (
    // A click on the button, by a key as well, is one on its row.
    <tr
      className="cursor-pointer border-t border-border/50 leading-5 hover:bg-muted/40 @max-md:*:align-top"
      onClick={onToggle}
    >
      <th scope="row" className="w-full px-2 py-2 text-left font-normal">
        <button
          type="button"
          role="checkbox"
          aria-checked={isShown}
          className="flex items-center gap-3 text-left @max-md:items-start"
        >
          <span
            className="flex size-3.5 shrink-0 items-center justify-center rounded-sm border-2 transition-colors @max-md:mt-0.75"
            style={{ borderColor: line.color.dot, background: isShown ? line.color.dot : 'transparent' }}
          >
            {isShown && <Check className="size-2.5 text-white dark:text-black" strokeWidth={3} />}
          </span>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 @max-md:block">
            <span translate="no" className="text-sm wrap-anywhere">
              {line.label}
            </span>
            {note ? (
              // In a narrow list it has a line below the name and the numbers, without making the name's column wider.
              <span className="text-xs text-muted-foreground @max-md:mr-[calc(2.75rem-100cqw)] @max-md:block @max-md:w-[calc(100cqw-2.75rem)]">
                {note}
              </span>
            ) : null}
          </span>
        </button>
      </th>
      {final > 0 && (
        <>
          <td className="px-2 py-2 text-right tabular-nums">{formatCount(started)}</td>
          <td className="px-2 py-2 text-right tabular-nums">{formatCount(converted)}</td>
          <td className="px-2 py-2 text-right font-medium tabular-nums">
            {Number.isNaN(rate) ? '–' : formatRate(rate)}
          </td>
        </>
      )}
    </tr>
  )
}

const PartList = ({
  overTime: { dates, final, from, lines },
  granularity,
  timeZone,
  shown,
  limitNote,
  ...props
}: Shared & {
  shown: readonly RateLine[]
  limitNote: string | undefined
  ofPeople: boolean
  onToggle: (line: RateLine) => void
}) => {
  const last = dates[final - 1]
  const end = last && (nextZoneBucket(last, granularity, timeZone) ?? last)
  const days = end && fmtChipRange({ from: dates[0], to: new Date(end.getTime() - 1) }, timeZone)
  return (
    <div className="@container relative -mx-2 text-xs">
      {days ? (
        // Above the heads of the numbers, or beside them where the page has the room.
        <p className={cn('px-2 pt-1 text-muted-foreground', !limitNote && '@2xl:absolute')}>
          <span>{finalText(days, final, granularity)}</span>
          {limitNote && (
            <>
              {' · '}
              <span className="inline-block">{limitNote}</span>
            </>
          )}
        </p>
      ) : null}
      <table className="w-full">
        {days ? (
          <thead className="text-muted-foreground">
            <tr className="whitespace-nowrap">
              <td />
              <th scope="col" className="px-2 py-1 text-right font-normal">
                {from
                  ? t({ message: 'Got there', context: 'how many got to the step that a funnel is split by' })
                  : t({ message: 'Started', context: 'how many began a funnel' })}
              </th>
              <th scope="col" className="px-2 py-1 text-right font-normal">
                <Trans context="how many got through a funnel">Completed</Trans>
              </th>
              <th scope="col" className="px-2 py-1 text-right font-normal">
                <Trans context="a funnel's rate">Conversion</Trans>
              </th>
            </tr>
          </thead>
        ) : null}
        <tbody>
          {lines.map(line => (
            <PartRow
              key={line.label}
              line={line}
              final={final}
              granularity={granularity}
              ofPeople={props.ofPeople}
              isShown={shown.includes(line)}
              onToggle={() => props.onToggle(line)}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** A funnel's conversion rate as a line, or one line for each part of a breakdown over a list of them all. */
export const FunnelOverTime = ({
  overTime,
  granularity,
  timeZone,
  oncePer,
  comparedTo,
  before,
  showsTrend = false,
  goals,
  compact = false,
  help,
  onEndCaption,
  captions,
}: Shared & {
  // The property that a person counts once per, if not once.
  oncePer?: string
  // What the earlier period is called, from when it is asked for, and then its answer.
  comparedTo?: string
  before?: OverTime
  showsTrend?: boolean
  goals?: readonly Goal[]
  compact?: boolean
  // Left out where nobody can change the chart from here.
  help?: Help
  onEndCaption?: (caption: EndCaption | undefined) => void
  // What stands right under the chart.
  captions?: (drawn: { hasBand: boolean; comparison: 'line' | 'few' | undefined }) => ReactNode
}) => {
  const { dates, final, open, limit, steps, from, lines } = overTime
  const [line] = lines
  const isSplit = hasBreakdown(line.breakdown)
  const ofPeople = oncePer === undefined

  // The parts somebody ticked or unticked, by name: the next answer can have them in another order, or others.
  const [ticked, setTicked] = useState<ReadonlyMap<string, boolean>>(new Map())
  const shown = useMemo(() => {
    if (!isSplit) return lines
    const first = firstShown(lines, final)
    return lines.filter(line => ticked.get(line.label) ?? first.includes(line))
  }, [isSplit, lines, final, ticked])
  const toggle = (line: RateLine) => setTicked(last => new Map(last).set(line.label, !shown.includes(line)))

  const names = isSplit ? shown.map(({ label }) => label) : [t({ message: 'Conversion', context: "a funnel's rate" })]
  const { data, hover } = useMemo(() => {
    const rates = shown.map(ratesOf)
    const few = ofPeople ? t`too few people` : t`too few`
    const labels = uniqueStepLabels(steps.map(name => ({ name })))
    const ends = [labels[0], labels[labels.length - 1]]
    const ofParts: ChartHover = {
      value: (bucket, series) => {
        const rate = rates[series][bucket]
        if (Number.isNaN(rate)) return few
        const [share, people] = [formatRate(rate), formatCount(shown[series].started[bucket])]
        return t`${share} of ${people}`
      },
    }
    const ofAll: ChartHover = {
      value: bucket => (Number.isNaN(rates[0][bucket]) ? few : formatRate(rates[0][bucket])),
      rows: bucket =>
        [shown[0].started, shown[0].converted].map((people, i) => ({
          label: ends[i],
          value: formatCount(people[bucket]),
        })),
    }
    return {
      data: dates.map((date, bucket) => ({ date, values: rates.map(rate => rate[bucket]) })),
      hover: isSplit ? ofParts : ofAll,
    }
  }, [dates, shown, steps, isSplit, ofPeople])

  const band = useMemo(() => {
    const ranges = isSplit || !ofPeople ? undefined : likelyBand(line, final)
    return ranges && { label: t`Likely`, ranges }
  }, [isSplit, ofPeople, line, final])
  const compared = useMemo(
    () => (isSplit || !before ? undefined : compareRates(overTime, before, granularity)),
    [isSplit, overTime, before, granularity],
  )
  const comparison = useMemo(() => {
    if (!compared || compared.values.every(Number.isNaN)) return undefined
    return { label: comparedTo ?? '', values: compared.values, color: fadedSeriesColor(line.color) }
  }, [compared, comparedTo, line])
  // Two days in a row make a line, so a single final one can't.
  const linesUp = comparison?.values.some((rate, i, rates) => i > 0 && !Number.isNaN(rate + rates[i - 1]))
  const lacksLine = !isSplit && before && final > 1 && !linesUp
  const trend = useMemo(
    () => (showsTrend && !isSplit ? rateTrend(overTime, line, granularity) : undefined),
    [showsTrend, isSplit, overTime, line, granularity],
  )
  const trends = useMemo(() => trend && [trend], [trend])

  const [first, last] = [steps[0], steps[steps.length - 1]]
  const within = formatWholeSpan(durationSeconds(limit) ?? 0)
  // On a tile, where neither a setting nor the chart's name says it.
  const limitNote = compact
    ? t({ message: `within ${within}`, context: 'how long people had to get through a funnel' })
    : undefined
  const figures = (): ChartFigures => {
    const { rate, highest, lowest } = rateFigures(line, final)
    const stats: ChartFigures['stats'] = limitNote ? [{ value: limitNote }] : []
    if (highest !== undefined) stats.push({ label: t`highest`, value: formatRate(highest) })
    if (lowest !== undefined) stats.push({ label: t`lowest`, value: formatRate(lowest) })
    if (!comparedTo) {
      const each = ofPeople ? (
        t`each person once`
      ) : (
        <Trans>
          each <SentName>{oncePer}</SentName> once
        </Trans>
      )
      stats.push({ label: each, value: formatRate(line.once) })
    }
    const longest = wordedChange(formatRate(0.888), final >= 14 ? 'chance' : undefined)
    return {
      headline: Number.isNaN(rate) ? '–' : formatRate(rate),
      unit: Number.isNaN(rate) ? undefined : averageText(granularity),
      stats,
      growth: growthFigure(trend, granularity),
      change: comparedTo ? { label: t`down from`, longest, ...(compared && changeOf(compared)) } : undefined,
    }
  }

  const height = compact ? 'min-h-30 w-full flex-1' : 'h-70 w-full'
  return (
    <div className={compact ? 'flex h-full min-h-0 flex-col gap-2' : 'space-y-1'}>
      {from && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            Each line counts only those who got to <SentName>{from}</SentName>, by when they started.
          </Trans>
        </p>
      )}
      {final === 0 && (
        <NoneFinal overTime={overTime} granularity={granularity} timeZone={timeZone} compact={compact} help={help} />
      )}
      {final > 0 && !isSplit && (
        <Figures
          figures={figures()}
          name={t`${first} → ${last} within ${within}`}
          dot={line.color.dot}
          compact={compact}
          wraps={!compact}
        />
      )}
      {shown.some(hasRate) ? (
        <div className={compact ? 'min-h-30 min-w-0 flex-1' : 'min-w-0'}>
          <LineChart
            data={data}
            seriesNames={names}
            seriesColors={shown.map(({ color }) => color)}
            granularity={granularity}
            valueFormat={RATE_FORMAT}
            timeZone={timeZone}
            comparison={comparison}
            band={band}
            goals={goals}
            trends={trends}
            end={open}
            hover={hover}
            onEndCaption={onEndCaption}
            className={compact ? 'h-full min-h-30 w-full' : undefined}
          />
        </div>
      ) : (
        <div className={cn('flex items-center justify-center', height)}>
          {shown.length > 0 && (
            <p className="text-center text-sm text-muted-foreground">
              {noLineText(FEWEST_PEOPLE, granularity, ofPeople)}
            </p>
          )}
        </div>
      )}
      {captions?.({ hasBand: !!band, comparison: linesUp ? 'line' : lacksLine ? 'few' : undefined })}
      {isSplit && (
        <div className={compact ? 'max-h-1/2 shrink-0 overflow-y-auto overflow-x-hidden px-2' : 'pt-3'}>
          <PartList
            overTime={overTime}
            granularity={granularity}
            timeZone={timeZone}
            shown={shown}
            limitNote={limitNote}
            ofPeople={ofPeople}
            onToggle={toggle}
          />
        </div>
      )}
    </div>
  )
}
