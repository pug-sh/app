import { plural, t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import type { ReactNode, Ref } from 'react'
import type { Idea, IdeaTest, Search } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { CONSENT_DOCS_URL } from '@/components/cookieless-note'
import { fmtDate } from '@/lib/date-presets'
import { formatCount, sentenceGap } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { type Aim, saidKey, triedFor, writtenIn } from './aims'
import { LARGE, UNDER_LARGE } from './look'
import { pileOf } from './piles'
import { AimName } from './thing-name'
import { lastResult } from './tries'
import { DAY_MS, isEarly, isTooEarly, obstacleHere, type obstacleTo } from './verdicts'

// The job that tests ideas at night has a run that works at least once a day, so this leaves a day to spare.
const NIGHTLY_MS = 2 * DAY_MS

export const isRecent = (time: Date | null | undefined, now: Date) =>
  !!time && now.getTime() - time.getTime() <= NIGHTLY_MS

// One written since the last night has had no night yet, and neither has a server that got its ideas today. The server
// doesn't say what is missing: the job may not run, may fail, or may find every idea too big for a query.
export const missesNights = (ideas: Idea[], nightly: boolean, now: Date) =>
  !nightly && ideas.some(({ createTime }) => !isRecent(tsToDate(createTime), now))

export const MissedNights = () => (
  <Trans>
    Pug hasn't tested ideas at night lately, so their numbers stay as they are until somebody opens one and tests it
    again.
  </Trans>
)

/** The last thing in its paragraph. It ends in no full stop, so a sentence behind it would seem to belong to it. */
export const ConsentLink = () => (
  <a href={CONSENT_DOCS_URL} target="_blank" rel="noreferrer" className="text-link hover:underline underline-offset-4">
    <Trans>How consent works</Trans>
  </a>
)

/** Why nobody at all counts for an idea about coming back. */
export const WhyNobody = ({ obstacle }: { obstacle: NonNullable<ReturnType<typeof obstacleTo>> }) => {
  if (obstacle.is === 'new') {
    const answers = fmtDate(obstacle.answers)
    const start = fmtDate(obstacle.start)
    return t`Pug is new here, so at first everybody looks like a new person. Whether people come back can be tested from ${answers} on, with those who come after ${start}. What they do on the same day can be tested already.`
  }
  return (
    <>
      <Trans>Pug can't tell who comes back here, because visitors haven't accepted cookies.</Trans>
      {sentenceGap()}
      <Trans>What they do on the same day can still be tested.</Trans>
      {sentenceGap()}
      <ConsentLink />
    </>
  )
}

/** How many came so far, and how many of them came back, or reached what has this name. */
export const HowFew = ({
  test: { arrivalCount, reachedCount, firstArrivalTime },
  name,
}: {
  test: IdeaTest
  name?: ReactNode
}) => {
  const arrivals = Number(arrivalCount)
  const first = tsToDate(firstArrivalTime)
  if (arrivals === 0 || !first) {
    return name ? t`There were no visits so far.` : t`No new person has their second week behind them yet.`
  }
  const reached = formatCount(Number(reachedCount))
  const day = fmtDate(first)
  if (name) {
    return (
      <Trans>
        Of the <Plural value={arrivals} one="# visit" other="# visits" /> since {day}, {reached} reached “{name}”.
      </Trans>
    )
  }
  return plural(arrivals, {
    one: `Of the # new person since ${day}, ${reached} came back in their second week.`,
    other: `Of the # new people since ${day}, ${reached} came back in their second week.`,
  })
}

// When to look again, where pug expects an answer on a day.
export const expectedDay = (tests: IdeaTest[], now: Date) => {
  const expected = tests.map(({ comparison }) => tsToDate(comparison?.expectedTime)?.getTime() ?? 0)
  const soonest = Math.min(...expected.filter(time => time > now.getTime()))
  return Number.isFinite(soonest) ? fmtDate(new Date(soonest)) : undefined
}

export const EveryNight = () => (
  <Trans>Pug tests your ideas again every night, and answers once there are enough.</Trans>
)

/**
 * Whom the numbers about coming back leave out, where that is most of who came. It is never so for a goal, which counts
 * them among the others.
 */
export const OnlyOthers = ({
  counts: { arrivalCount, cookielessCount },
  className,
}: {
  counts: Pick<IdeaTest | Search, 'arrivalCount' | 'cookielessCount'>
  className?: string
}) =>
  cookielessCount > arrivalCount && (
    <p className={className}>
      <Trans>
        Pug can't tell whether visitors who haven't accepted cookies come back, so only the others count here.
      </Trans>
      {sentenceGap()}
      <ConsentLink />
    </p>
  )

/** An idea about a new event is tested from its first day on, so the others say more about the project. */
export const widestOf = (tests: IdeaTest[]) =>
  tests.reduce((most, test) => (test.arrivalCount > most.arrivalCount ? test : most))

/** How little the widest of a project's tests has to go by. */
export const WhyEarly = ({ test, name }: { test: IdeaTest; name?: ReactNode }) => {
  if (isEarly(test)) return <HowFew test={test} name={name} />
  return name ? (
    <Trans>Too few visitors have done any of these so far.</Trans>
  ) : (
    <Trans>Too few people have done any of these so far.</Trans>
  )
}

/** Whether some of a project's own ideas have a test that is older than it should be. */
export const missesTests = (aim: Aim<Goal>, nightly: boolean, now: Date) => {
  const written = writtenIn(aim)
  return written.some(({ test }) => test) && missesNights(written, nightly, now)
}

/** What stands large where nothing is worth trying, or nobody can say so yet. */
export const NoAnswer = ({
  aim,
  nightly,
  searching,
  isToldBeside,
  now,
  heading,
}: {
  aim: Aim<Goal>
  nightly: boolean
  // Whether pug looks by itself.
  searching: boolean
  // Whether it says beside this why it is too early, and until when.
  isToldBeside: boolean
  now: Date
  heading: Ref<HTMLHeadingElement>
}) => {
  const { ideas, event, goal, search } = aim
  const name = event && <AimName event={event} goal={goal} />
  const tests = ideas.flatMap(({ test }) => test ?? [])
  const obstacle = obstacleHere(aim)
  const day = expectedDay(tests, now)
  const misses = !isToldBeside && missesTests(aim, nightly, now)

  let title: ReactNode
  let text: ReactNode
  let leftOut: ReactNode
  if (tests.length === 0 && !search) {
    title = <Trans>None of these has been tested yet</Trans>
    text = nightly && t({ message: 'Pug does it tonight.', context: 'several ideas' })
  } else if (!isTooEarly(ideas)) {
    // What was tried before says by itself what came of it.
    const others = ideas.filter(idea => !lastResult(idea))
    // Whatever nobody can say yet may be worth trying after all.
    const notWorth = others.filter(idea => pileOf(idea) === 'notWorth').length
    title =
      others.length < ideas.length ? <Trans>Nothing else stands out yet</Trans> : <Trans>Nothing stands out yet</Trans>
    if (search && searching) {
      const tried = triedFor(aim)
      text = plural(tried, {
        one: 'Pug tried # thing and keeps looking.',
        other: 'Pug tried # things and keeps looking.',
      })
    } else {
      text =
        notWorth > 0 &&
        plural(notWorth, {
          one: "Pug tested # thing that people do here. It isn't worth trying so far.",
          other: 'Pug tested # things that people do here. None of them is worth trying so far.',
        })
    }
  } else if (obstacle?.is === 'cookieless') {
    title = <Trans>Pug can't say what brings people back here</Trans>
    text = <WhyNobody obstacle={obstacle} />
  } else {
    title = name ? (
      <Trans>Too early to say what leads to “{name}”</Trans>
    ) : (
      <Trans>Too early to say what brings people back</Trans>
    )
    if (!isToldBeside && obstacle) {
      text = <WhyNobody obstacle={obstacle} />
    } else if (!isToldBeside) {
      const widest = widestOf(tests)
      text = (
        <>
          <WhyEarly test={widest} name={name} />
          {sentenceGap()}
          {nightly && (day ? t`Pug can probably say more around ${day}.` : <EveryNight />)}
        </>
      )
      leftOut = <OnlyOthers counts={widest} />
    }
  }

  return (
    <>
      <h2 ref={heading} tabIndex={-1} className={LARGE}>
        <span key={saidKey(aim)}>{title}</span>
      </h2>
      {(text || misses) && (
        <div className={cn('space-y-2.5', UNDER_LARGE)}>
          {text && <p key={saidKey(aim)}>{text}</p>}
          {leftOut}
          {misses && (
            <p>
              <MissedNights />
            </p>
          )}
        </div>
      )}
    </>
  )
}
