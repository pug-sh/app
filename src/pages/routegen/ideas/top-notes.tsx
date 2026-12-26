import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { Idea, IdeaTest } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { CONSENT_DOCS_URL } from '@/components/cookieless-note'
import { fmtDate } from '@/lib/date-presets'
import { formatCount, sentenceGap } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { DAY_MS, isEarly, isReturn, obstacleTo } from './verdicts'

// The job that tests ideas at night has a run that works at least once a day, so this leaves a day to spare.
const NIGHTLY_MS = 2 * DAY_MS

export const isRecent = (time: Date | null | undefined, now: Date) =>
  !!time && now.getTime() - time.getTime() <= NIGHTLY_MS

// It ends in no full stop, so a space follows it in Chinese too.
const ConsentLink = () => (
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

const howFewCameBack = ({ arrivalCount, reachedCount, firstArrivalTime }: IdeaTest) => {
  const arrivals = Number(arrivalCount)
  const first = tsToDate(firstArrivalTime)
  if (arrivals === 0 || !first) return t`No new person has their second week behind them yet.`
  const reached = formatCount(Number(reachedCount))
  const day = fmtDate(first)
  return plural(arrivals, {
    one: `Of the # new person since ${day}, ${reached} came back in their second week.`,
    other: `Of the # new people since ${day}, ${reached} came back in their second week.`,
  })
}

// Why Pug can't tell yet who comes back, or never can.
const whyNot = (ideas: Idea[], nightly: boolean, now: Date) => {
  const tested = ideas.filter(idea => isReturn(idea) && idea.test)
  const testMs = ({ test }: Idea) => tsToDate(test?.testTime)?.getTime() ?? 0
  const [latest] = [...tested].sort((a, b) => testMs(b) - testMs(a))
  if (!latest) return undefined

  const obstacle = obstacleTo(latest, now)
  if (obstacle?.is === 'new') {
    const answers = fmtDate(obstacle.answers)
    const start = fmtDate(obstacle.start)
    return t`Pug is new here, so at first everybody looks like a new person. Whether people come back can be tested from ${answers} on, with those who come after ${start}. What they do on the same day can be tested already.`
  }
  if (obstacle) {
    return (
      <>
        <Trans>Pug can't tell who comes back here, because visitors haven't accepted cookies.</Trans>
        {sentenceGap()}
        <ConsentLink />
        <Trans>What they do on the same day can still be tested.</Trans>
      </>
    )
  }

  // An idea about a new event is tested from its first day on, so the others say more about the project.
  const tests = tested.flatMap(({ test }) => test ?? [])
  const widest = tests.reduce((most, test) => (test.arrivalCount > most.arrivalCount ? test : most))
  if (!isEarly(widest)) return undefined
  return (
    <>
      {widest.cookielessCount > widest.arrivalCount ? (
        <>
          <Trans>
            Pug can't tell whether visitors who haven't accepted cookies come back, so only the others count here.
          </Trans>
          {sentenceGap()}
          <ConsentLink />
        </>
      ) : (
        <>
          <Trans>Pug can't say yet what brings people back here.</Trans>
          {sentenceGap()}
        </>
      )}
      {/* In its own element, since a page translator keeps the numbers of the test before. */}
      <span>{howFewCameBack(widest)}</span>
      {sentenceGap()}
      {nightly && <Trans>Pug tests your ideas again every night, and answers once there are enough.</Trans>}
    </>
  )
}

// What keeps all the ideas here from an answer, once and not in each row.
export const TopNotes = ({ ideas, nightly, now }: { ideas: Idea[]; nightly: boolean; now: Date }) => {
  const why = whyNot(ideas, nightly, now)
  // One written since the last night has had no night yet, and neither has a server that got its ideas today. The server
  // doesn't say what is missing: the job may not run, may fail, or may find every idea too big for a query.
  const isMissingNights = !nightly && ideas.some(({ createTime }) => !isRecent(tsToDate(createTime), now))
  if (!why && !isMissingNights) return null
  return (
    <div className="mb-8 max-w-2xl space-y-2.5 text-sm text-pretty">
      {why && <p>{why}</p>}
      {isMissingNights && (
        <p>
          <Trans>
            Pug hasn't tested ideas at night lately, so their numbers stay as they are until somebody opens one and
            tests it again.
          </Trans>
        </p>
      )}
    </div>
  )
}
