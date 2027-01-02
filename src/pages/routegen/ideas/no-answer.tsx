import { plural, t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { type ReactNode, type Ref, useId } from 'react'
import type { Idea, IdeaTest } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { CONSENT_DOCS_URL } from '@/components/cookieless-note'
import { fmtDate } from '@/lib/date-presets'
import { formatCount, sentenceGap } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { type Aim, saidKey } from './aims'
import { LARGE, NOTE, SMALL_TITLE, UNDER_LARGE } from './look'
import { pileOf } from './piles'
import { AimName } from './thing-name'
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

/** Ends in no full stop, so a space follows it in Chinese too. */
export const ConsentLink = () => (
  <>
    <a
      href={CONSENT_DOCS_URL}
      target="_blank"
      rel="noreferrer"
      className="text-link hover:underline underline-offset-4"
    >
      <Trans>How consent works</Trans>
    </a>{' '}
  </>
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
      <ConsentLink />
      <Trans>What they do on the same day can still be tested.</Trans>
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
const expectedDay = (tests: IdeaTest[], now: Date) => {
  const expected = tests.map(({ comparison }) => tsToDate(comparison?.expectedTime)?.getTime() ?? 0)
  const soonest = Math.min(...expected.filter(time => time > now.getTime()))
  return Number.isFinite(soonest) ? fmtDate(new Date(soonest)) : undefined
}

const EveryNight = () => <Trans>Pug tests your ideas again every night, and answers once there are enough.</Trans>

const WhyEarly = ({ tests, name }: { tests: IdeaTest[]; name?: ReactNode }) => {
  // An idea about a new event is tested from its first day on, so the others say more about the project.
  const widest = tests.reduce((most, test) => (test.arrivalCount > most.arrivalCount ? test : most))

  let why: ReactNode
  if (isEarly(widest)) why = <HowFew test={widest} name={name} />
  else if (name) why = <Trans>Too few visitors have done any of these so far.</Trans>
  else why = <Trans>Too few people have done any of these so far.</Trans>

  return (
    <>
      {!name && widest.cookielessCount > widest.arrivalCount && (
        <>
          <Trans>
            Pug can't tell whether visitors who haven't accepted cookies come back, so only the others count here.
          </Trans>
          {sentenceGap()}
          <ConsentLink />
        </>
      )}
      {why}
    </>
  )
}

/** What stands large where nothing is worth trying, or nobody can say so yet. */
export const NoAnswer = ({
  aim,
  nightly,
  now,
  heading,
}: {
  aim: Aim<Goal>
  nightly: boolean
  now: Date
  heading: Ref<HTMLHeadingElement>
}) => {
  const { ideas, event, goal } = aim
  const name = event && <AimName event={event} goal={goal} />
  const tests = ideas.flatMap(({ test }) => test ?? [])
  const obstacle = obstacleHere(ideas)
  const day = expectedDay(tests, now)

  let title: ReactNode
  let text: ReactNode
  if (tests.length === 0) {
    title = <Trans>None of these has been tested yet</Trans>
    text = nightly && t({ message: 'Pug does it tonight.', context: 'several ideas' })
  } else if (!isTooEarly(ideas)) {
    // Whatever nobody can say yet may be worth trying after all.
    const notWorth = ideas.filter(idea => pileOf(idea) === 'notWorth').length
    title = <Trans>Nothing stands out yet</Trans>
    text =
      notWorth > 0 &&
      plural(notWorth, {
        one: "Pug tested # thing that people do here. It isn't worth trying so far.",
        other: 'Pug tested # things that people do here. None of them is worth trying so far.',
      })
  } else if (obstacle?.is === 'cookieless') {
    title = <Trans>Pug can't say what brings people back here</Trans>
    text = <WhyNobody obstacle={obstacle} />
  } else {
    title = name ? (
      <Trans>Too early to say what leads to “{name}”</Trans>
    ) : (
      <Trans>Too early to say what brings people back</Trans>
    )
    text = obstacle ? (
      <WhyNobody obstacle={obstacle} />
    ) : (
      <>
        <WhyEarly tests={tests} name={name} />
        {sentenceGap()}
        {nightly && (day ? t`Pug can probably say more around ${day}.` : <EveryNight />)}
      </>
    )
  }

  return (
    <>
      <h2 ref={heading} tabIndex={-1} className={LARGE}>
        <span key={saidKey(aim)}>{title}</span>
      </h2>
      <div className={cn('space-y-2.5', UNDER_LARGE)}>
        {text && <p key={saidKey(aim)}>{text}</p>}
        {tests.length > 0 && missesNights(ideas, nightly, now) && (
          <p>
            <MissedNights />
          </p>
        )}
      </div>
    </>
  )
}

/** The same beside something else that stands large until then, with the day first. */
export const WhenMore = ({ aim, nightly, now }: { aim: Aim<Goal>; nightly: boolean; now: Date }) => {
  const { ideas, event, goal } = aim
  const titleId = useId()
  const tests = ideas.flatMap(({ test }) => test ?? [])
  const obstacle = obstacleHere(ideas)

  let when: ReactNode
  let why: ReactNode
  if (tests.length === 0) {
    when = nightly && <Trans>Tonight</Trans>
    why = <Trans>Pug hasn't tested your ideas yet.</Trans>
  } else if (obstacle) {
    why = <WhyNobody obstacle={obstacle} />
  } else {
    const day = nightly && expectedDay(tests, now)
    when = day && <Trans>Around {day}</Trans>
    why = (
      <>
        <WhyEarly tests={tests} name={event && <AimName event={event} goal={goal} />} />
        {nightly && !day && (
          <>
            {sentenceGap()}
            <EveryNight />
          </>
        )}
      </>
    )
  }

  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className={SMALL_TITLE}>
        <Trans>When Pug can say more</Trans>
      </h3>
      <div key={saidKey(aim)} className="mt-2 space-y-2">
        {when && <p className="text-sm">{when}</p>}
        <p className={NOTE}>{why}</p>
        {tests.length > 0 && missesNights(ideas, nightly, now) && (
          <p className={NOTE}>
            <MissedNights />
          </p>
        )}
      </div>
    </section>
  )
}
