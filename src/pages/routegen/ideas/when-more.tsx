import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { type ReactNode, useId } from 'react'
import type { Search } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { fmtDate, startOfDay } from '@/lib/date-presets'
import { getSeriesColor } from '@/lib/event-colors'
import { formatCount, sentenceGap } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { type Aim, isToBeSearched, saidKey } from './aims'
import { NOTE, SMALL_TITLE } from './look'
import {
  EveryNight,
  expectedDay,
  MissedNights,
  missesTests,
  OnlyOthers,
  WhyEarly,
  WhyNobody,
  widestOf,
} from './no-answer'
import { AimName } from './thing-name'
import { obstacleHere } from './verdicts'

const Progress = ({ share, kind }: { share: number; kind: string }) => {
  useAtomValue(themeRevisionAtom)
  return (
    <div aria-hidden className="mt-3 h-1.5 rounded-full bg-foreground/10">
      <div
        className="h-full min-w-1.5 rounded-full"
        style={{ width: `${share * 100}%`, backgroundColor: getSeriesColor(kind).dot }}
      />
    </div>
  )
}

// How many came so far, and how many it takes. New visitors for who comes back, and visits for what they do on the same
// day, as in the numbers of an idea.
const howFar = ({ arrivalCount, neededArrivalCount, triedCount }: Search, isVisits: boolean) => {
  const arrivals = Number(arrivalCount)
  const needed = formatCount(Number(neededArrivalCount))
  if (neededArrivalCount > 0n) {
    return isVisits
      ? plural(arrivals, {
          one: `# visit so far. Pug needs at most ${needed} for its first answer.`,
          other: `# visits so far. Pug needs at most ${needed} for its first answer.`,
        })
      : plural(arrivals, {
          one: `# new visitor so far. Pug needs at most ${needed} for its first answer.`,
          other: `# new visitors so far. Pug needs at most ${needed} for its first answer.`,
        })
  }
  if (triedCount === 0n) {
    return t`Pug tries what 100 visitors or more have done, unless nearly everybody does it. There is nothing like that yet.`
  }
  return isVisits
    ? plural(arrivals, {
        one: "# visit so far. Pug can't say yet how many it takes.",
        other: "# visits so far. Pug can't say yet how many it takes.",
      })
    : plural(arrivals, {
        one: "# new visitor so far. Pug can't say yet how many it takes.",
        other: "# new visitors so far. Pug can't say yet how many it takes.",
      })
}

// By what pug's own search says.
const BySearch = ({
  search,
  event,
  searching,
  now,
}: {
  search: Search
  event: Aim<Goal>['event']
  searching: boolean
  now: Date
}) => {
  const needed = Number(search.neededArrivalCount)
  const expected = tsToDate(search.expectedTime)
  // It can pass before the next search, which then has an answer or names another day.
  const day = searching && expected && expected >= startOfDay(now) && fmtDate(expected)
  return (
    <>
      {needed > 0 && (
        <>
          {day && <p className="text-sm">{t`By ${day}`}</p>}
          {/* In the colour of what somebody wants more of: of its event, or of a visit. */}
          <Progress share={Number(search.arrivalCount) / needed} kind={event?.kind ?? 'session_start'} />
        </>
      )}
      <p className={NOTE}>{howFar(search, !!event)}</p>
      <OnlyOthers counts={search} className={NOTE} />
    </>
  )
}

// By the tests of the project's ideas, where pug doesn't look by itself.
const ByTests = ({ aim: { ideas, event, goal }, nightly, now }: { aim: Aim<Goal>; nightly: boolean; now: Date }) => {
  const tests = ideas.flatMap(({ test }) => test ?? [])
  if (tests.length === 0) {
    return (
      <>
        {nightly && (
          <p className="text-sm">
            <Trans>Tonight</Trans>
          </p>
        )}
        <p className={NOTE}>
          <Trans>Pug hasn't tested your ideas yet.</Trans>
        </p>
      </>
    )
  }

  const day = nightly && expectedDay(tests, now)
  const widest = widestOf(tests)
  return (
    <>
      {day && (
        <p className="text-sm">
          <Trans>Around {day}</Trans>
        </p>
      )}
      <p className={NOTE}>
        <WhyEarly test={widest} name={event && <AimName event={event} goal={goal} />} />
        {nightly && !day && (
          <>
            {sentenceGap()}
            <EveryNight />
          </>
        )}
      </p>
      <OnlyOthers counts={widest} className={NOTE} />
    </>
  )
}

/** When to come back, beside what stands large until then, with the day first. */
export const WhenMore = ({
  aim,
  nightly,
  searching,
  now,
}: {
  aim: Aim<Goal>
  nightly: boolean
  // Whether pug looks by itself.
  searching: boolean
  now: Date
}) => {
  const titleId = useId()
  const { ideas, event, search } = aim
  const obstacle = obstacleHere(aim)

  let told: ReactNode
  // Where pug had nothing to try, an idea that somebody has written down since says more.
  const tests = ideas.flatMap(({ test }) => test ?? [])
  if (obstacle) {
    told = (
      <p className={NOTE}>
        <WhyNobody obstacle={obstacle} />
      </p>
    )
  } else if (search && (search.triedCount > 0n || tests.length === 0)) {
    told = <BySearch search={search} event={event} searching={searching} now={now} />
  } else if (isToBeSearched(aim, searching)) {
    told = (
      <>
        <p className="text-sm">{t`By tomorrow`}</p>
        <p className={NOTE}>{t`Pug hasn't looked at this yet.`}</p>
      </>
    )
  } else {
    told = <ByTests aim={aim} nightly={nightly} now={now} />
  }

  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className={SMALL_TITLE}>
        <Trans>When Pug can say more</Trans>
      </h3>
      <div key={saidKey(aim)} className="mt-2 space-y-2">
        {told}
        {missesTests(aim, nightly, now) && (
          <p className={NOTE}>
            <MissedNights />
          </p>
        )}
      </div>
    </section>
  )
}
