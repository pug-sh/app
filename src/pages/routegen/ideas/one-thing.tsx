import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import type { ReactNode, Ref } from 'react'
import { TryResult, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { useCan } from '@/auth/can'
import LoadError from '@/components/load-error'
import { Button } from '@/components/ui/button'
import { fmtDate } from '@/lib/date-presets'
import { getSeriesColor } from '@/lib/event-colors'
import { formatCount, sentenceGap } from '@/lib/intl'
import { showInAddress } from './address'
import type { Aim } from './aims'
import { GetThere } from './crowds'
import { Details, DetailsPlaceholder } from './details'
import { runOf, type TestRun, testIdeaAtom, testRunsAtom } from './ideas.atoms'
import { LARGE, TEXT_BUTTON, UNDER_LARGE } from './look'
import { WhyNobody } from './no-answer'
import type { Thing } from './piles'
import { outOf } from './shares'
import { AimName, ThingName } from './thing-name'
import { turnsFor } from './tries'
import { pressesAtom, pressOf } from './tries.atoms'
import { actionFor, TryButton, TryNote } from './try-button'
import { Questions, TryCrowds, TryLead } from './trying'
import { useWhole } from './use-whole'
import { doNow, obstacleHere, obstacleNow, obstacleTo, sharesOf, waitingLine } from './verdicts'

// A quarter of all who come is a lot to get more of.
const FEW = 0.25

// What to do about it, in a line above its name.
const leadOf = ({ pile, reason }: Thing<Goal>, goal: ReactNode, isFirst: boolean) => {
  const isReturn = !goal
  if (pile === 'worth') {
    if (isFirst) {
      return isReturn
        ? t`Try this next: get more new visitors to do this`
        : t`Try this next: get more visitors to do this`
    }
    return isReturn
      ? t`Also worth trying: get more new visitors to do this`
      : t`Also worth trying: get more visitors to do this`
  }
  if (reason === 'needed')
    return isReturn ? t`Keep this, your goals need it` : t`Keep this, it helps with something else`
  if (reason === 'step') return <Trans>Keep this, it's a step on the way to “{goal}”</Trans>
  return pile === 'notWorth' ? t`Not worth pushing` : t`Can't say yet`
}

// What pug found, where that isn't in the numbers below it.
const Finding = ({ verdict, goal }: { verdict: Verdict; goal?: ReactNode }) => {
  switch (verdict) {
    case Verdict.NO_DIFFERENCE:
      return goal ? (
        <Trans>Visitors who do this reach “{goal}” about as often as similar visitors who don't.</Trans>
      ) : (
        <Trans>People who do this come back about as often as similar people who don't.</Trans>
      )
    case Verdict.ONLY_KEEN:
      return goal ? (
        <Trans>It looks good at first, but similar visitors who don't do it reach “{goal}” about as often.</Trans>
      ) : (
        <Trans>It looks good at first, but similar people who don't do it come back about as often.</Trans>
      )
    case Verdict.OTHER_WAY:
      return goal ? (
        <Trans>Visitors who do this reach “{goal}” less often than similar visitors who don't.</Trans>
      ) : (
        <Trans>People who do this come back less often than similar people who don't.</Trans>
      )
    case Verdict.STOPPED_HOLDING_UP:
      return goal ? (
        <Trans>
          Visitors who did this used to reach “{goal}” more often than similar visitors. Those who came since don't.
        </Trans>
      ) : (
        <Trans>People who did this used to come back more often than similar people. Those who came since don't.</Trans>
      )
    case Verdict.ALMOST_EVERYBODY:
      return <Trans>Almost everybody does this, so too few others are left to compare them with.</Trans>
    case Verdict.NOT_THROUGHOUT:
      return goal ? (
        <Trans>
          Visitors who do this reached “{goal}” more often than similar visitors, but only part of the time.
        </Trans>
      ) : (
        <Trans>People who do this came back more often than similar people, but only part of the time.</Trans>
      )
    case Verdict.CANNOT_TELL:
      return (
        <Trans>
          Pug compared them with similar people in two ways, and the two don't agree. More people won't settle it.
        </Trans>
      )
    default:
      return null
  }
}

const howManyDoIt = ({ idea, pile }: Thing<Goal>) => {
  const share = doNow(idea)
  const { count, of: total } = outOf(share ?? 0)
  if (!share || count === 0) return undefined
  const of = formatCount(total)
  return pile === 'worth' && share < FEW
    ? plural(count, { one: `Only # of ${of} does it now.`, other: `Only # of ${of} do it now.` })
    : plural(count, { one: `# of ${of} does it now.`, other: `# of ${of} do it now.` })
}

// Whether an idea has an answer to show in numbers. One that this build has no words for has only those.
const hasNumbers = ({ idea: { test }, pile }: Thing<Goal>) =>
  !!test && (pile !== 'open' || test.verdict === Verdict.UNSPECIFIED)

// What pug found, or how far it is. Before there is a test, each text is all that its element holds, or a page translator
// would keep the one before it.
const Standing = ({
  thing,
  goal,
  run,
  obstacle,
  day,
  nightly,
  now,
}: {
  thing: Thing<Goal>
  // The name of what visits reach, or nothing where people come back.
  goal?: ReactNode
  run?: TestRun
  obstacle: ReturnType<typeof obstacleNow>
  // From when on it can be tested, where it says beside this why that is.
  day?: string
  nightly: boolean
  now: Date
}) => {
  const { idea } = thing
  const { test } = idea
  if (!test || obstacle === 'early') {
    if (run === 'running') {
      return (
        <>
          <p className="animate-pulse motion-reduce:animate-none">{t`Testing`}</p>
          <p>{t`This can take up to a minute.`}</p>
        </>
      )
    }
    if (run) {
      return (
        <>
          <p>{t`Couldn't be tested`}</p>
          {nightly && <p>{t`Pug tries again tonight.`}</p>}
        </>
      )
    }
    if (test) return <p>{t`Tested too early`}</p>
    return (
      <>
        <p>{t`Not tested yet`}</p>
        {nightly && <p>{t`Pug does it tonight.`}</p>}
      </>
    )
  }

  // More people wouldn't help, so it says why nobody counts.
  const here = obstacle && obstacleTo(idea)
  if (here && day) return <p key={day}>{t`Pug can test this from ${day} on.`}</p>
  if (here) {
    return (
      <p>
        <WhyNobody obstacle={here} />
      </p>
    )
  }
  if (test.verdict === Verdict.NEEDS_MORE_PEOPLE) return <p>{waitingLine(idea, now)}</p>

  const doIt = hasNumbers(thing) && howManyDoIt(thing)
  const finding = thing.pile !== 'worth' && test.verdict !== Verdict.UNSPECIFIED
  if (!doIt && !finding) return null
  return (
    <p>
      {doIt}
      {doIt && finding && sentenceGap()}
      {finding && <Finding verdict={test.verdict} goal={goal} />}
    </p>
  )
}

/** One idea, large: what to do about it, how many do it, and what comes with it. */
export const OneThing = ({
  thing,
  aim,
  isFirst,
  goalId,
  isOpen,
  onToggle,
  isToldBeside,
  rival,
  canTry,
  nightly,
  now,
  heading,
  goToLarge,
  focusLarge,
  goOn,
}: {
  thing: Thing<Goal>
  aim: Aim<Goal>
  // Whether it is what to try next.
  isFirst: boolean
  // The goal with its event, if it is one already.
  goalId?: string
  // Whether what pug knows about it is open.
  isOpen: boolean
  onToggle: () => void
  // Whether it says beside this why it is too early, and until when.
  isToldBeside: boolean
  // What is being tried for the same, where that is something else.
  rival?: Thing<Goal>
  // Whether somebody can begin to try something here.
  canTry: boolean
  nightly: boolean
  now: Date
  heading: Ref<HTMLHeadingElement>
  // Changes something, and puts the focus on the heading.
  goToLarge: (change: () => void) => void
  focusLarge: () => void
  // Shows what else there is for the same.
  goOn: () => void
}) => {
  const { idea, isFound, pile } = thing
  const { test } = idea
  const attempt = thing.trying ?? thing.tried
  const whole = useWhole(thing)
  const can = useCan()
  const run = runOf(idea, useAtomValue(testRunsAtom))
  const testIdea = useSetAtom(testIdeaAtom)
  const goal = aim.event && <AimName event={aim.event} goal={aim.goal} />
  const here = obstacleHere(aim)
  const obstacle = obstacleNow(idea, here, now)
  const day = isToldBeside && here?.is === 'new' ? fmtDate(here.answers) : undefined
  const isUntested = !test || obstacle === 'early'
  const canUpdate = can('update', 'idea')
  // A test wouldn't move on what somebody tries.
  const canTest = isUntested && !attempt && !isFound && run !== 'running' && canUpdate
  const hasAnswer = !!attempt || (!isUntested && test.verdict !== Verdict.NEEDS_MORE_PEOPLE)
  const action = canUpdate ? actionFor(thing, !!rival, canTry) : undefined
  const running = (thing.trying ?? rival?.trying)?.id
  const presses = useAtomValue(pressesAtom)
  const press = pressOf(presses, idea.id, turnsFor(idea, aim.ideas))
  const isHeld = aim.ideas.some(({ id }) => id !== idea.id && presses.get(id)?.is === 'starting')

  // What a test changes is written anew, since a page translator would keep the words from before it.
  const tested = String(test?.testTime?.seconds)
  const { now: shares } = sharesOf(idea)
  const differs = test?.verdict === Verdict.HOLDS_UP || test?.verdict === Verdict.OTHER_WAY

  let testLabel = t`Test now`
  if (run) testLabel = t`Try again`
  else if (test) testLabel = t`Test again`

  let howLabel = hasAnswer ? t`How does Pug know?` : t`More about this`
  if (isOpen) howLabel = hasAnswer ? t`Hide how Pug knows` : t`Less about this`

  return (
    <>
      {attempt && <TryLead attempt={attempt} now={now} />}
      {!attempt && test?.verdict !== Verdict.UNSPECIFIED && (
        <p className="mb-1.5 text-sm text-muted-foreground">
          <span key={tested}>{leadOf(thing, goal, isFirst)}</span>
        </p>
      )}
      <h2 ref={heading} tabIndex={-1} className={LARGE}>
        <ThingName idea={idea} goal={thing.goal} />
      </h2>
      <div role="status" className={UNDER_LARGE}>
        {attempt ? (
          <Questions attempt={attempt} goal={goal} nightly={nightly} now={now} />
        ) : (
          <Standing
            key={tested}
            thing={thing}
            goal={goal}
            run={run}
            obstacle={obstacle}
            day={day}
            nightly={nightly}
            now={now}
          />
        )}
      </div>
      {attempt && <TryCrowds idea={idea} attempt={attempt} goal={goal} />}
      {!attempt && !isUntested && hasNumbers(thing) && shares && (
        <GetThere
          key={tested}
          shares={shares}
          differs={differs}
          color={getSeriesColor(idea.event?.kind ?? '').dot}
          goal={goal}
        />
      )}
      <div className="mt-7 space-y-3 print:hidden">
        {/* Just: pug compares with the four weeks before the press, so long after the change nothing would differ. */}
        {action && !thing.trying && (
          <p className="text-sm text-muted-foreground text-pretty">
            <Trans>Just changed something so that more people do this? Pug compares before and after.</Trans>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
          {action && (
            <TryButton
              thing={thing}
              action={action}
              running={running}
              press={press}
              isHeld={isHeld}
              // Or another one would stand large by the answer, without what it says of this press.
              onPress={() => showInAddress(idea.id, isOpen)}
              onFinished={goOn}
              onGone={focusLarge}
            />
          )}
          {canTest && (
            <Button
              variant="outline"
              size="sm"
              // The button goes while the test runs, and would take the focus with it.
              onClick={() => goToLarge(() => void testIdea(idea))}
            >
              {testLabel}
            </Button>
          )}
          <button type="button" aria-expanded={isOpen} onClick={onToggle} className={TEXT_BUTTON}>
            {howLabel}
          </button>
          {(action || press) && <TryNote press={press} thing={thing} rival={rival} />}
        </div>
      </div>
      {isOpen && whole.isLoading && <DetailsPlaceholder />}
      {isOpen && !whole.isLoading && (
        <Details
          idea={whole.idea}
          aim={aim}
          goal={thing.goal}
          goalId={goalId}
          isFound={isFound}
          attempt={attempt}
          failure={
            whole.hasFailed && (
              <LoadError message={t`Couldn't load everything about this`} retry={whole.ask} disabled={whole.isAsking} />
            )
          }
          canSet={pile === 'worth' && attempt?.result !== TryResult.DID_NOT_HELP}
          run={isUntested ? undefined : run}
          isUntested={isUntested}
          nightly={nightly}
          now={now}
          onDeleted={goOn}
        />
      )}
    </>
  )
}
