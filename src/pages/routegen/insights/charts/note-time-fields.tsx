import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { CalendarDays, Plus, X } from 'lucide-react'
import { type RefObject, useId, useLayoutEffect, useRef, useState } from 'react'
import type { RootProps } from 'react-day-picker'
import { flushSync } from 'react-dom'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { FocusableDayButton } from '@/components/focusable-day-button'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { NoteDraft } from '@/data/annotations.atoms'
import { i18n } from '@/lib/language'
import { calendarWords } from '@/lib/languages'
import { civilToInstant, floorToZoneBucket, nextZoneBucket, type ZonedCivil, zonedCivil } from '@/lib/timezone'
import { fmtDay } from './helpers'
import { type EndPreset, endPreset, formatSpan, rangeError, rangeMs, startsDay } from './note-ranges'
import { formatWhen } from './note-text'

const PRESETS: { preset: EndPreset; name: MessageDescriptor }[] = [
  { preset: 'hour', name: msg`1 hour` },
  { preset: 'day', name: msg`1 day` },
  { preset: 'week', name: msg`1 week` },
  { preset: 'now', name: msg`until now` },
  { preset: 'ongoing', name: msg`still going` },
]

// Beside the first line of its row, which a narrow phone may wrap. Each holds both words, one of them hidden, so that
// both rows' fields start at the same place whichever word is longer.
const RowLabel = ({ isEnd = false }: { isEnd?: boolean }) => (
  <span className="grid min-w-8 shrink-0 justify-items-start leading-8 text-muted-foreground *:[grid-area:1/1]">
    <span className={isEnd ? 'invisible' : undefined}>
      <Trans context="of a note">Start</Trans>
    </span>
    <span className={isEnd ? undefined : 'invisible'}>
      <Trans context="of a note">End</Trans>
    </span>
  </span>
)

// oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
const ROW_CLASS = 'flex min-h-8 min-w-0 flex-wrap items-center gap-2'

const twoDigits = (n: number) => String(n).padStart(2, '0')

type Span = Pick<NoteDraft, 'start' | 'end' | 'ongoing'>

const lengthOf = ({ start, end, ongoing }: Span, timeZone: string) => {
  if (!ongoing) return end ? formatSpan(rangeMs(start, end, timeZone)) : ''
  const now = new Date()
  const length = formatSpan(rangeMs(start, now, timeZone))
  return start < now ? t`${length} so far` : ''
}

// The app's Calendar makes its root and its days anew each time it is drawn, which takes the one with the focus away.
const CALENDAR_PARTS = {
  Root: ({ rootRef, ...props }: RootProps) => <div data-slot="calendar" ref={rootRef} {...props} />,
  DayButton: FocusableDayButton,
}

// A day of the project's calendar and, when timed, a time on its clock. Without one it gives the day's start.
function NoteTimeField({
  isEnd = false,
  value,
  timeZone,
  timed,
  earliest,
  problemId,
  readOnly,
  dayRef,
  clockRef,
  onChange,
}: {
  // Whether it is the note's end, and not its start.
  isEnd?: boolean
  value: Date
  timeZone: string
  timed: boolean
  // Days before its day can't be picked.
  earliest?: Date
  // Of what says why it is wrong, while it is.
  problemId?: string
  readOnly?: boolean
  dayRef: RefObject<HTMLButtonElement | null>
  clockRef: RefObject<HTMLInputElement | null>
  // typed is whether the time changed, as it does with each digit.
  onChange: (value: Date, typed: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const popup = useRef<HTMLDivElement>(null)
  const civil = zonedCivil(value, timeZone)
  const change = (changed: Partial<ZonedCivil>, typed: boolean) =>
    onChange(civilToInstant({ ...civil, second: 0, ms: 0, ...changed }, timeZone), typed)
  const shownDay = fmtDay(value, timeZone)
  const shownTime = `${twoDigits(civil.hour)}:${twoDigits(civil.minute)}`

  // Not left to React, which would write the value attribute too: Firefox then draws the box anew, and a time that is
  // only partly there loses the rest.
  const showTime = () => {
    const clock = clockRef.current
    if (clock && clock.value !== shownTime) clock.value = shownTime
  }
  useLayoutEffect(showTime, [shownTime, timed])

  const invalid = { 'aria-invalid': problemId !== undefined, 'aria-describedby': problemId }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              ref={dayRef}
              variant="outline"
              // As the field it is, like the time beside it.
              className="bg-transparent font-normal"
              aria-label={isEnd ? t`End date: ${shownDay}` : t`Start date: ${shownDay}`}
              {...invalid}
            />
          }
        >
          <CalendarDays aria-hidden className="text-muted-foreground" />
          <span>{shownDay}</span>
        </PopoverTrigger>
        <PopoverContent
          ref={popup}
          align="start"
          aria-label={isEnd ? t`End date` : t`Start date`}
          className="w-auto p-0"
          data-pug-no-capture
          // The day the arrow keys start from, which is the one it has.
          // oxlint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
          initialFocus={() => popup.current?.querySelector<HTMLElement>('[role="gridcell"] [tabindex="0"]') ?? null}
        >
          <Calendar
            mode="single"
            required
            timeZone={timeZone}
            selected={value}
            // An end before the start is on a day that can't be picked.
            defaultMonth={earliest && earliest > value ? earliest : value}
            disabled={earliest && { before: earliest }}
            components={CALENDAR_PARTS}
            {...calendarWords()}
            onSelect={picked => {
              setOpen(false)
              const { year, month, day } = zonedCivil(picked, timeZone)
              if (timed) change({ year, month, day }, false)
              else onChange(floorToZoneBucket(picked, Granularity.DAY, timeZone), false)
            }}
          />
        </PopoverContent>
      </Popover>
      {timed ? (
        <Input
          ref={clockRef}
          type="time"
          step={60}
          // Firefox offers to clear one that isn't.
          required
          aria-label={isEnd ? t`End time` : t`Start time`}
          {...invalid}
          // As wide as the person's own clock needs, which may have an AM and a PM.
          className="w-auto dark:scheme-dark"
          readOnly={readOnly}
          onChange={e => {
            // It has no value while it is only partly there.
            if (!e.target.value) return
            const [hour, minute] = e.target.value.split(':').map(Number)
            change({ hour, minute }, true)
          }}
          onBlur={showTime}
        />
      ) : null}
    </>
  )
}

// When a note being written is: its start, and an end once it is given one.
export function NoteTimeFields({
  start,
  end,
  ongoing,
  timeZone,
  capped = true,
  checked,
  readOnly,
  onChange,
}: Span & {
  timeZone: string
  // Whether the server holds the range to 400 days, which rangeCapped tells.
  capped?: boolean
  // Whether a save was tried, from when on what is wrong is told at once.
  checked: boolean
  readOnly?: boolean
  onChange: (changed: Partial<Span>) => void
}) {
  // Whole days show no times, until someone asks for them or types one.
  const [wantsTimes, setWantsTimes] = useState(false)
  const timed = wantsTimes || !startsDay(start, timeZone) || (end !== undefined && !startsDay(end, timeZone))
  // A range ends as the day after its last one starts. Among days alone, people mean the last one.
  const shownEnd = end && (timed ? end : new Date(end.getTime() - 1))

  const problem = shownEnd && rangeError(start, shownEnd, capped)
  const problemId = useId()
  // A time is often wrong on the way to being right, so nothing is said of one being typed until its box is left.
  const [typing, setTyping] = useState(false)
  const told = checked || !typing ? problem : undefined

  const change = (changed: Partial<Span>, typed = false) => {
    if (typed) setWantsTimes(true)
    setTyping(typed && (typing || !problem))
    onChange(changed)
  }
  const endBy = (preset: EndPreset) => change({ end: undefined, ...endPreset(start, preset, timeZone, new Date()) })

  const startDay = useRef<HTMLButtonElement>(null)
  const startClock = useRef<HTMLInputElement>(null)
  const endDay = useRef<HTMLButtonElement>(null)
  const endClock = useRef<HTMLInputElement>(null)
  const addEnd = useRef<HTMLButtonElement>(null)
  // For what goes as it is pressed: the keyboard's focus goes on to what it was pressed for.
  const goOnTo = (next: RefObject<HTMLElement | null>, act: () => void) => {
    flushSync(act)
    next.current?.focus()
  }

  return (
    <div className="flex flex-col gap-2" onBlur={() => setTyping(false)}>
      <div className="flex gap-2">
        <RowLabel />
        <div className={ROW_CLASS}>
          <NoteTimeField
            value={start}
            timeZone={timeZone}
            timed={timed}
            readOnly={readOnly}
            dayRef={startDay}
            clockRef={startClock}
            onChange={(value, typed) => change({ start: value }, typed)}
          />
          {timed ? null : (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              onClick={() => goOnTo(startClock, () => setWantsTimes(true))}
            >
              <Plus aria-hidden />
              <Trans>Add a time</Trans>
            </Button>
          )}
        </div>
      </div>
      {end || ongoing ? (
        <div role="group" aria-label={t`End`} className="flex gap-2">
          <RowLabel isEnd />
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex gap-2">
              <div className={ROW_CLASS}>
                {shownEnd ? (
                  <NoteTimeField
                    isEnd
                    value={shownEnd}
                    timeZone={timeZone}
                    timed={timed}
                    earliest={start}
                    problemId={told && problemId}
                    readOnly={readOnly}
                    dayRef={endDay}
                    clockRef={endClock}
                    onChange={(value, typed) =>
                      change(
                        { end: timed ? value : (nextZoneBucket(value, Granularity.DAY, timeZone) ?? value) },
                        typed,
                      )
                    }
                  />
                ) : (
                  <span>
                    <Trans>Still going</Trans>
                  </span>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t`Remove end`}
                onClick={() => goOnTo(addEnd, () => change({ end: undefined, ongoing: false }))}
              >
                <X aria-hidden />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1">
              {PRESETS.map(({ preset, name }) => (
                <Button
                  key={preset}
                  type="button"
                  variant="outline"
                  size="xs"
                  // For the five to share a line.
                  className="px-1.5"
                  onClick={() => endBy(preset)}
                >
                  {i18n._(name)}
                </Button>
              ))}
            </div>
            {told ? (
              <FieldError id={problemId}>{told}</FieldError>
            ) : (
              <p role="status" className="min-h-5 text-muted-foreground">
                {problem ? null : (
                  <>
                    <span aria-hidden>{lengthOf({ start, end, ongoing }, timeZone)}</span>
                    {/* With both ends: nothing else tells a screen reader that a date above has changed. */}
                    <span className="sr-only">{formatWhen({ start, end, ongoing }, timeZone)}</span>
                  </>
                )}
              </p>
            )}
          </div>
        </div>
      ) : (
        <Button
          ref={addEnd}
          type="button"
          variant="ghost"
          size="xs"
          className="-ml-2 self-start text-muted-foreground"
          onClick={() => goOnTo(endDay, () => endBy(timed ? 'hour' : 'day'))}
        >
          <Plus aria-hidden />
          <Trans>Add an end</Trans>
        </Button>
      )}
    </div>
  )
}
