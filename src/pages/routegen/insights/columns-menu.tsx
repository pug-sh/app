import type { MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Columns3, Plus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Choice } from '@/components/choice'
import type { TimeRange } from '@/components/date-range-picker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { isComposing } from '@/lib/composing'
import { granularityDisabledReason } from '@/lib/granularity'
import { nameComma } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { type DayRange, MAX_RANGES, nextRange, parseDay, type RetentionDays, rangeName } from './retention-days'

const EACH_DAY = msg`Each day`

const EACH: Partial<Record<Granularity, MessageDescriptor>> = {
  [Granularity.HOUR]: msg`Each hour`,
  [Granularity.WEEK]: msg`Each week`,
  [Granularity.MONTH]: msg`Each month`,
}

const days = (...pairs: [number, number][]) => pairs.map(([firstDay, lastDay]) => ({ firstDay, lastDay }))

const SETS = [
  { label: msg`Days 1–3, 4–7, 8–14, 15–30`, ranges: days([1, 3], [4, 7], [8, 14], [15, 30]) },
  { label: msg`First 7, 30 and 90 days`, ranges: days([0, 6], [0, 29], [0, 89]) },
]

const areSame = (a: readonly DayRange[], b: readonly DayRange[]) =>
  a.length === b.length && a.every(({ firstDay, lastDay }, i) => firstDay === b[i].firstDay && lastDay === b[i].lastDay)

const DayField = ({
  label,
  day,
  fits,
  onChange,
}: {
  label: string
  day: number
  fits: (day: number) => boolean
  onChange: (day: number) => void
}) => {
  // What is typed stays put until the field is left. Only then does the other end give way to it, since a 14 begins as
  // a 1.
  const [draft, setDraft] = useState<string>()
  const commit = () => {
    const typed = parseDay(draft ?? '')
    if (typed !== undefined && typed !== day) onChange(typed)
    setDraft(undefined)
  }
  return (
    <Input
      aria-label={label}
      inputMode="numeric"
      className="h-7 w-13 shrink-0 px-2 text-xs tabular-nums md:text-xs"
      value={draft ?? String(day)}
      onFocus={event => event.target.select()}
      onChange={event => {
        setDraft(event.target.value)
        const typed = parseDay(event.target.value)
        if (typed !== undefined && fits(typed)) onChange(typed)
      }}
      onBlur={commit}
      onKeyDown={event => {
        if (event.key === 'Enter' && !isComposing(event)) commit()
      }}
    />
  )
}

const RangeRow = ({
  range,
  onChange,
  onRemove,
}: {
  range: DayRange
  onChange: (range: DayRange) => void
  onRemove: () => void
}) => {
  const { firstDay, lastDay } = range
  return (
    <div role="group" aria-label={rangeName(range)} className="flex items-center gap-1.5 text-xs">
      <Trans>
        Days{' '}
        <DayField
          label={t`First day`}
          day={firstDay}
          fits={day => day <= lastDay}
          onChange={day => onChange({ firstDay: day, lastDay: Math.max(day, lastDay) })}
        />{' '}
        to{' '}
        <DayField
          label={t`Last day`}
          day={lastDay}
          fits={day => day >= firstDay}
          onChange={day => onChange({ firstDay: Math.min(day, firstDay), lastDay: day })}
        />
      </Trans>
      <Button size="icon-xs" variant="ghost" onClick={onRemove} aria-label={t`Remove these days`}>
        <X className="size-3.5" />
      </Button>
    </div>
  )
}

/** What each column of a retention is, on a chip that opens the choices. */
export const ColumnsMenu = ({
  value: { rollingDays, dayRanges },
  onChange,
  isOpenEnded,
  granularity,
  timeRange,
}: {
  value: RetentionDays
  onChange: (days: Partial<RetentionDays>) => void
  // Whether the chart says who came back on or after a day, which a range has an end for.
  isOpenEnded: boolean
  granularity: Granularity
  // The page's, which can be too long for a row for each day. A tile's board has its own.
  timeRange?: TimeRange
}) => {
  const add = useRef<HTMLButtonElement>(null)
  const each = i18n._(EACH[granularity] ?? EACH_DAY)
  const count = dayRanges.length
  const chosen = [
    rollingDays && t`24-hour days`,
    count > 0 && plural(count, { one: '# range', other: '# ranges' }),
  ].filter(Boolean)
  const rangesBlocked = isOpenEnded ? t`Day ranges don't go with “Came back on or after”` : null

  const remove = (index: number) => {
    onChange({ dayRanges: dayRanges.filter((_, i) => i !== index) })
    // The pressed button can go with its row, and Add is off until a full list has room.
    setTimeout(() => add.current?.focus(), 0)
  }

  return (
    <Popover>
      <PopoverTrigger className="inline-flex h-7 items-center overflow-hidden rounded-md border border-border text-xs transition-colors hover:bg-muted/40">
        <span className="flex h-full items-center gap-1 bg-muted/50 px-2 text-muted-foreground">
          <Columns3 className="size-3" />
          <Trans>columns</Trans>
        </span>
        <span className="flex h-full items-center px-2">{chosen.join(nameComma()) || each}</span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t`Columns`}
        // In dark, --input is the popover's own color, and the fields would have no edge.
        className="w-80 space-y-3 [--input:var(--border)]"
      >
        <div role="group" aria-label={t`A day is`} className="space-y-1.5">
          <p className="text-xs text-muted-foreground">
            <Trans>A day is</Trans>
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Choice
              label={t`A calendar day`}
              selected={!rollingDays}
              onSelect={() => onChange({ rollingDays: false })}
            />
            <Choice
              label={t`24 hours`}
              selected={rollingDays}
              blockedReason={rollingDays || count > 0 ? null : granularityDisabledReason(Granularity.DAY, timeRange)}
              onSelect={() => onChange({ rollingDays: true })}
            />
          </div>
        </div>
        <div role="group" aria-label={t`Columns`} className="space-y-1.5">
          <p className="text-xs text-muted-foreground">
            <Trans>Columns</Trans>
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Choice label={each} selected={count === 0} onSelect={() => onChange({ dayRanges: [] })} />
            {SETS.map(({ label, ranges }) => (
              <Choice
                key={ranges.length}
                label={i18n._(label)}
                selected={areSame(ranges, dayRanges)}
                blockedReason={rangesBlocked}
                onSelect={() => onChange({ dayRanges: ranges })}
              />
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          {dayRanges.map((range, index) => (
            <RangeRow
              key={index}
              range={range}
              onChange={next => onChange({ dayRanges: dayRanges.map((last, i) => (i === index ? next : last)) })}
              onRemove={() => remove(index)}
            />
          ))}
          <Button
            ref={add}
            size="sm"
            variant="ghost"
            className="-ml-2"
            disabled={isOpenEnded || count >= MAX_RANGES}
            onClick={() => onChange({ dayRanges: [...dayRanges, nextRange(dayRanges)] })}
          >
            <Plus className="size-3.5" />
            <Trans>Add days</Trans>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
