import { plural, select, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Check, Hourglass, Minus } from 'lucide-react'
import type { ReactNode } from 'react'
import { type Idea, type Try, TryResult, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { fmtDate, startOfDay } from '@/lib/date-presets'
import { getSeriesColor } from '@/lib/event-colors'
import { formatCount, sentenceGap } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { DoIt, GetThere } from './crowds'
import { isRecent } from './no-answer'
import { pairOf } from './shares'
import { type Counts, countBefore, countsOf } from './tries'
import { sharesIn } from './verdicts'

// What the page says of something that somebody tries to get more people to do: since when, whether more people do it,
// and whether it helps. It speaks of new visitors where people are to come back, and of visitors where they are to reach
// something. Each text is all that its element holds, or a page translator would keep the one from the night before.

const resultLine = (result: TryResult) => {
  switch (result) {
    case TryResult.WORKS:
      return t`It looks like this works`
    case TryResult.DID_NOT_HELP:
      return t`This didn't help`
    default:
      return t`Pug can't tell whether this helps`
  }
}

const hasResult = ({ result }: Try) => result !== TryResult.UNSPECIFIED

const leadOf = (attempt: Try, now: Date) => {
  if (hasResult(attempt)) return resultLine(attempt.result)
  const start = tsToDate(attempt.startTime)
  if (!start || start >= startOfDay(now)) return t`From today on, you're trying to get more people to do this`
  const day = fmtDate(start)
  return t`You've been trying to get more people to do this since ${day}`
}

const Line = ({ isWorking, className, children }: { isWorking: boolean; className: string; children: string }) => (
  <p className={cn('flex items-center', isWorking ? 'text-positive' : 'text-muted-foreground', className)}>
    {isWorking && <Check className="size-[1.15em] shrink-0" />}
    <span>{children}</span>
  </p>
)

/** What came of a try, in small below the name of what was tried. */
export const Result = ({ attempt: { result } }: { attempt: Try }) => (
  <Line isWorking={result === TryResult.WORKS} className="mt-0.5 gap-1 text-xs">
    {resultLine(result)}
  </Line>
)

/** What stands above the name: since when somebody tries it, and in the end what came of it. */
export const TryLead = ({ attempt, now }: { attempt: Try; now: Date }) => (
  <Line isWorking={attempt.result === TryResult.WORKS} className="mb-1.5 gap-1.5 text-sm">
    {leadOf(attempt, now)}
  </Line>
)

interface Answer {
  isYes?: boolean
  text: string
}

// What stands before the numbers. They never contradict it.
type Lead = 'yes' | 'looks' | 'notYet' | 'no' | 'unclear'

const leadFor = ({ now, before }: Counts, isOver: boolean): Lead => {
  // Pug can be unsure of what looks clear: a quarter more of them, and more than one.
  const looksHigher = before !== undefined && now - before > 1 && now >= before * 1.25
  if (isOver) return looksHigher || before === undefined ? 'unclear' : 'no'
  return looksHigher ? 'looks' : 'notYet'
}

const inNumbers = (lead: Lead, counts: Counts, isReturn: boolean) => {
  const now = formatCount(counts.now)
  const of = formatCount(counts.of)
  if (counts.before === undefined) {
    if (lead === 'yes') {
      return isReturn
        ? t`Yes: ${now} of ${of} new visitors, more than before.`
        : t`Yes: ${now} of ${of} visitors, more than before.`
    }
    return isReturn
      ? t`${select(lead, { unclear: 'Not clearly', other: 'Not yet' })}: ${now} of ${of} new visitors.`
      : t`${select(lead, { unclear: 'Not clearly', other: 'Not yet' })}: ${now} of ${of} visitors.`
  }
  if (counts.before === counts.now) {
    return isReturn
      ? t`${select(lead, { no: 'No', other: 'Not yet' })}: ${now} of ${of} new visitors, as before.`
      : t`${select(lead, { no: 'No', other: 'Not yet' })}: ${now} of ${of} visitors, as before.`
  }
  const before = formatCount(counts.before)
  return isReturn
    ? t`${select(lead, { yes: 'Yes', looks: 'It looks like it so far', no: 'No', unclear: 'Not clearly', other: 'Not yet' })}: ${now} of ${of} new visitors, and ${before} before.`
    : t`${select(lead, { yes: 'Yes', looks: 'It looks like it so far', no: 'No', unclear: 'Not clearly', other: 'Not yet' })}: ${now} of ${of} visitors, and ${before} before.`
}

// While too few have come since.
const tooEarly = (attempt: Try, isReturn: boolean) => {
  const before = countBefore(attempt)
  if (!before) return t`Too early to say.`
  const of = formatCount(before.of)
  return isReturn
    ? plural(before.count, {
        one: `Too early to say. Before, # of ${of} new visitors did it.`,
        other: `Too early to say. Before, # of ${of} new visitors did it.`,
      })
    : plural(before.count, {
        one: `Too early to say. Before, # of ${of} visitors did it.`,
        other: `Too early to say. Before, # of ${of} visitors did it.`,
      })
}

const doMore = (attempt: Try, isReturn: boolean): Answer => {
  const { moreDoIt: isYes } = attempt
  const isOver = hasResult(attempt)
  const counts = countsOf(attempt)
  if (counts) return { isYes, text: inNumbers(isYes ? 'yes' : leadFor(counts, isOver), counts, isReturn) }
  if (isYes) return { isYes, text: t`Yes, more than before.` }
  return { text: isOver ? t`Too few people to say.` : tooEarly(attempt, isReturn) }
}

// What looks like an end can turn around until the day on which pug is sure.
const unlessItTurns = (verdict: Verdict, day?: string) => {
  switch (verdict) {
    case Verdict.ALMOST_EVERYBODY:
      return day
        ? t`Nearly everybody does it so far, so hardly anybody is left to compare them with. If it stays that way, Pug will be sure around ${day}.`
        : t`Nearly everybody does it so far, so hardly anybody is left to compare them with.`
    case Verdict.CANNOT_TELL:
      return day
        ? t`Pug compared them with similar people in two ways, and the two don't agree so far. If it stays that way, Pug will be sure around ${day}.`
        : t`Pug compared them with similar people in two ways, and the two don't agree so far.`
    case Verdict.NO_DIFFERENCE:
    case Verdict.ONLY_KEEN:
    case Verdict.OTHER_WAY:
    case Verdict.STOPPED_HOLDING_UP:
      return day
        ? t`It doesn't look like it so far. If it stays that way, Pug will be sure around ${day}.`
        : t`It doesn't look like it so far.`
    default:
      return day ? t`Pug can probably say around ${day}.` : t`Too early to say.`
  }
}

const inTheEnd = ({ verdict, result }: Try, isReturn: boolean) => {
  if (result === TryResult.DID_NOT_HELP) {
    if (verdict === Verdict.OTHER_WAY) {
      return isReturn ? t`Less often than similar people.` : t`Less often than similar visitors.`
    }
    return isReturn ? t`No more often than similar people.` : t`No more often than similar visitors.`
  }
  switch (verdict) {
    case Verdict.ALMOST_EVERYBODY:
      return t`Nearly everybody does it, so hardly anybody is left to compare them with.`
    case Verdict.CANNOT_TELL:
      return t`Pug compared them with similar people in two ways, and the two don't agree. More people won't settle it.`
    default:
      return t`Pug couldn't find out within a year.`
  }
}

const helps = (attempt: Try, isReturn: boolean, day?: string): Answer => {
  const { verdict, comparison } = attempt
  const shares = sharesIn(comparison)
  // Both are so whether the try goes on or not. Where no more people do it, the first one doesn't make it work.
  if (verdict === Verdict.HOLDS_UP && shares) {
    const pair = pairOf(shares.did, shares.others, true)
    const did = formatCount(pair.did)
    const others = formatCount(pair.others)
    const of = formatCount(pair.of)
    return {
      isYes: true,
      text: isReturn
        ? t`Yes: ${did} of ${of}, and ${others} of ${of} similar people who don't do it.`
        : t`Yes: ${did} of ${of}, and ${others} of ${of} similar visitors who don't do it.`,
    }
  }
  if (verdict === Verdict.NOT_THROUGHOUT) {
    return {
      text: isReturn
        ? t`More often than similar people, but not all of the time.`
        : t`More often than similar visitors, but not all of the time.`,
    }
  }
  return { text: hasResult(attempt) ? inTheEnd(attempt, isReturn) : unlessItTurns(verdict, day) }
}

const Question = ({
  ask,
  answer: { isYes, text },
  isOver,
}: {
  ask: ReactNode
  answer: Answer
  // Whether nothing more is to come.
  isOver: boolean
}) => {
  let Mark = isOver ? Minus : Hourglass
  if (isYes) Mark = Check
  return (
    <li className="flex gap-3">
      <Mark className={cn('mt-1 size-4 shrink-0', isYes ? 'text-positive' : 'text-faint')} />
      <p>
        <span>{ask}</span>
        {sentenceGap()}
        <span className="text-muted-foreground">{text}</span>
      </p>
    </li>
  )
}

/** Whether more people do it, and whether those who do get there more often. */
export const Questions = ({
  attempt,
  goal,
  nightly,
  now,
}: {
  attempt: Try
  // The name of what visits are to reach, or nothing where people are to come back.
  goal?: ReactNode
  nightly: boolean
  now: Date
}) => {
  const { comparison, startTime, endTime } = attempt
  const isReturn = !goal
  const isOver = hasResult(attempt)
  const start = tsToDate(startTime)
  const end = tsToDate(endTime)
  const expected = tsToDate(comparison?.expectedTime)
  // Nobody but pug's job at night answers them.
  const day = nightly && expected && expected >= startOfDay(now) ? fmtDate(expected) : undefined
  const isStale = !nightly && !isOver && !isRecent(start, now)
  const from = start && fmtDate(start)
  const to = end && fmtDate(end)

  let doTheyGetThere: ReactNode = end ? t`Did they come back?` : t`Do they come back?`
  if (goal) {
    doTheyGetThere = (
      <span key={String(!!end)}>
        {end ? <Trans>Did they reach “{goal}”?</Trans> : <Trans>Do they reach “{goal}”?</Trans>}
      </span>
    )
  }
  return (
    <>
      {from && to && <p>{t`You tried to get more people to do this from ${from} to ${to}.`}</p>}
      <ul className="mt-6 space-y-3 text-base text-foreground">
        <Question
          ask={end ? t`Did more people do it?` : t`Do more people do it?`}
          answer={doMore(attempt, isReturn)}
          isOver={isOver}
        />
        <Question ask={doTheyGetThere} answer={helps(attempt, isReturn, day)} isOver={isOver} />
      </ul>
      {isStale && (
        <p className="mt-4">{t`Pug hasn't looked at this at night lately, so these numbers stay as they are.`}</p>
      )}
    </>
  )
}

/** How many did it since somebody began to try it, and before, as they were counted. */
export const Counted = ({ attempt: { startTime, since, before }, isReturn }: { attempt: Try; isReturn: boolean }) => {
  const start = tsToDate(startTime)
  const came = Number(since?.arrivalCount)
  if (!start || !since || came === 0) return null
  const day = fmtDate(start)
  const did = formatCount(Number(since.didCount))
  const cameBefore = formatCount(Number(before?.arrivalCount))
  const didBefore = formatCount(Number(before?.didCount))
  return (
    <p>
      <span>
        {isReturn
          ? plural(came, {
              one: `Counted from ${day} on: ${did} of # new visitor did this.`,
              other: `Counted from ${day} on: ${did} of # new visitors did this.`,
            })
          : plural(came, {
              one: `Counted from ${day} on: this was done in ${did} of # visit.`,
              other: `Counted from ${day} on: this was done in ${did} of # visits.`,
            })}
      </span>
      {!!before?.arrivalCount && (
        <>
          {sentenceGap()}
          <span>
            {isReturn
              ? t`Before, it was ${didBefore} of ${cameBefore}.`
              : t({ message: `Before, it was ${didBefore} of ${cameBefore}.`, context: 'so many of all visits' })}
          </span>
        </>
      )}
    </p>
  )
}

const CAME_TO: Partial<Record<TryResult, string>> = {
  [TryResult.WORKS]: 'works',
  [TryResult.DID_NOT_HELP]: 'no',
  [TryResult.CANNOT_TELL]: 'unclear',
}

const inBrief = ({ startTime, endTime, result }: Try) => {
  const start = tsToDate(startTime)
  const end = tsToDate(endTime)
  if (!start || !end) return undefined
  const from = fmtDate(start)
  const to = fmtDate(end)
  if (from === to) return t`Tried on ${from}, and stopped before Pug could say.`
  return t`Tried from ${from} to ${to}: ${select(CAME_TO[result] ?? 'stopped', {
    works: 'it looks like this works',
    no: "this didn't help",
    unclear: "Pug can't tell whether this helps",
    other: 'stopped before Pug could say',
  })}.`
}

/** When else somebody tried it, and what came of that. */
export const EarlierTries = ({ tries }: { tries: Try[] }) => {
  // Two that were stopped on the same day read alike.
  const said = new Set(tries.flatMap(each => inBrief(each) ?? []))
  return (
    said.size > 0 && (
      <div className="space-y-1 text-muted-foreground">
        {[...said].map(each => (
          <p key={each}>{each}</p>
        ))}
      </div>
    )
  )
}

/** The people behind the answer: who does it at all, and once it is known whether that helps, who of them gets there. */
export const TryCrowds = ({ idea, attempt, goal }: { idea: Idea; attempt: Try; goal?: ReactNode }) => {
  const { verdict, result, comparison, endTime } = attempt
  const color = getSeriesColor(idea.event?.kind ?? '').dot
  const shares = sharesIn(comparison)
  const counts = countsOf(attempt)
  if (shares && (verdict === Verdict.HOLDS_UP || result === TryResult.DID_NOT_HELP)) {
    const differs = verdict === Verdict.HOLDS_UP || verdict === Verdict.OTHER_WAY
    return <GetThere shares={shares} differs={differs} color={color} goal={goal} />
  }
  return counts ? <DoIt counts={counts} hasEnded={!!endTime} isReturn={!goal} color={color} /> : null
}
