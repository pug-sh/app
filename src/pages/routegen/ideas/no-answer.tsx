import { plural, t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import type { ReactNode, Ref } from 'react'
import { type Idea, type IdeaTest, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { CONSENT_DOCS_URL } from '@/components/cookieless-note'
import { fmtDate } from '@/lib/date-presets'
import { formatCount, sentenceGap } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import type { Aim } from './aims'
import { AimName } from './thing-name'
import { DAY_MS, isEarly, obstacleHere, type obstacleTo } from './verdicts'

// What stands large on the page, and the lines under it.
export const LARGE = cn('text-3xl leading-tight text-balance wrap-anywhere outline-none')
export const UNDER_LARGE = cn('mt-2 max-w-lg text-sm text-muted-foreground text-pretty')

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

// Why it is too early, and when to look again.
const TooFew = ({
  tests,
  name,
  nightly,
  now,
}: {
  tests: IdeaTest[]
  name?: ReactNode
  nightly: boolean
  now: Date
}) => {
  // An idea about a new event is tested from its first day on, so the others say more about the project.
  const widest = tests.reduce((most, test) => (test.arrivalCount > most.arrivalCount ? test : most))
  const expected = tests.map(({ comparison }) => tsToDate(comparison?.expectedTime)?.getTime() ?? 0)
  const soonest = Math.min(...expected.filter(time => time > now.getTime()))
  const day = Number.isFinite(soonest) && fmtDate(new Date(soonest))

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
      {sentenceGap()}
      {nightly && day && t`Pug can probably say more around ${day}.`}
      {nightly && !day && <Trans>Pug tests your ideas again every night, and answers once there are enough.</Trans>}
    </>
  )
}

/** What stands large where nothing is worth trying, or nobody can say so yet. */
export const NoAnswer = ({
  aim: { ideas, event, goal },
  nightly,
  now,
  heading,
}: {
  aim: Aim<Goal>
  nightly: boolean
  now: Date
  heading: Ref<HTMLHeadingElement>
}) => {
  const name = event && <AimName event={event} goal={goal} />
  const tests = ideas.flatMap(({ test }) => test ?? [])
  const isWaiting = tests.every(({ verdict }) => verdict === Verdict.NEEDS_MORE_PEOPLE)
  const obstacle = obstacleHere(ideas)

  let title: ReactNode
  let text: ReactNode
  if (tests.length === 0) {
    title = <Trans>None of these has been tested yet</Trans>
    text = nightly && t({ message: 'Pug does it tonight.', context: 'several ideas' })
  } else if (!isWaiting) {
    // A newer server's answer has no words here, so nobody can say that it isn't worth trying.
    const answers = new Set([Verdict.NEEDS_MORE_PEOPLE, Verdict.UNSPECIFIED])
    const answered = tests.filter(({ verdict }) => !answers.has(verdict)).length
    title = <Trans>Nothing stands out yet</Trans>
    text =
      answered > 0 &&
      plural(answered, {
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
      <TooFew tests={tests} name={name} nightly={nightly} now={now} />
    )
  }

  return (
    <>
      <h2 ref={heading} tabIndex={-1} className={LARGE}>
        {title}
      </h2>
      <div className={cn('space-y-2.5', UNDER_LARGE)}>
        {text && <p>{text}</p>}
        {tests.length > 0 && missesNights(ideas, nightly, now) && (
          <p>
            <MissedNights />
          </p>
        )}
      </div>
    </>
  )
}
