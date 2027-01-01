import { isFieldSet } from '@bufbuild/protobuf'
import { msg, plural, t } from '@lingui/core/macro'
import {
  type Comparison,
  ComparisonSchema,
  type Idea,
  type IdeaTest,
  Verdict,
} from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { fmtDate, startOfDay } from '@/lib/date-presets'
import { formatCount, sentenceGap } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { outOf } from './shares'

export const DAY_MS = 24 * 60 * 60 * 1000

// What a row says about its idea.
export const VERDICT_LABELS = {
  [Verdict.UNSPECIFIED]: undefined,
  [Verdict.HOLDS_UP]: msg`Holds up`,
  [Verdict.ONLY_KEEN]: msg`Only shows who is keen`,
  [Verdict.NO_DIFFERENCE]: msg`Makes no difference`,
  [Verdict.OTHER_WAY]: msg`Goes the other way`,
  [Verdict.NOT_THROUGHOUT]: msg`Not the whole time`,
  [Verdict.ALMOST_EVERYBODY]: msg`Almost everybody does it`,
  [Verdict.NEEDS_MORE_PEOPLE]: msg`Needs more people`,
  [Verdict.STOPPED_HOLDING_UP]: msg`Stopped holding up`,
  [Verdict.CANNOT_TELL]: msg`Can't tell`,
}

export interface Shares {
  // Of those who did it and have others like them, and of these others.
  did: number
  others: number
  // Of all who did it, and of everybody else, which is what one sees at first sight.
  allDid: number
  rest: number
}

const sharesIn = (comparison?: Comparison): Shares | undefined =>
  comparison && isFieldSet(comparison, ComparisonSchema.field.reachedShare)
    ? {
        did: comparison.reachedShare,
        others: comparison.othersReachedShare,
        allDid: comparison.didReachedShare,
        rest: comparison.restReachedShare,
      }
    : undefined

// The shares that a row shows, and those from before the idea was written down. None where they would only look like an
// answer: with too few people, whatever lies between them could be chance, and where Pug can't tell, a second comparison
// contradicts them.
export const sharesOf = ({ test }: Idea) => {
  if (!test || test.verdict === Verdict.NEEDS_MORE_PEOPLE || test.verdict === Verdict.CANNOT_TELL) return {}
  return { now: sharesIn(test.comparison), before: sharesIn(test.earlierComparison) }
}

// Of everybody a test looked at, those who did it. Once they are enough, its comparison is about those alone who came after
// the idea was written down, with the others in a second one. That one stays from an older test where all came after it.
const partsOf = ({ createTime, test }: Idea) => {
  const first = tsToDate(test?.firstArrivalTime)
  const written = tsToDate(createTime)
  const before = first && written && written > first ? test?.earlierComparison : undefined
  return [test?.comparison, before].filter(part => part !== undefined)
}

// The numbers stay while newer tests aren't clear. Once they are this old, they say when they are from.
export const OLD_MS = 7 * DAY_MS

// A part of them that a test counted newly, over all who came by then. Unknown where the two are from different times.
const shareOf = (idea: Idea, all: bigint | undefined, count: (part: Comparison) => number) => {
  const parts = partsOf(idea)
  const [tested, compared] = [tsToDate(idea.test?.testTime), tsToDate(idea.test?.comparisonTime)]
  const isOld = !!tested && !!compared && tested.getTime() - compared.getTime() > OLD_MS
  if (!all || parts.length === 0 || isOld) return undefined
  return Math.min(1, parts.reduce((sum, part) => sum + count(part), 0) / Number(all))
}

/** How many of all who come do it. */
export const doNow = (idea: Idea) => shareOf(idea, idea.test?.arrivalCount, ({ didCount }) => Number(didCount))

/** How many of those who reached what an idea is about had done it before. */
export const reachedAfter = (idea: Idea) =>
  shareOf(idea, idea.test?.reachedCount, ({ didCount, didReachedShare }) => Number(didCount) * didReachedShare)

// The months that its shares are made of. A single one is all of it.
export const monthsOf = (idea: Idea) => {
  const months = idea.test?.comparison?.months ?? []
  return sharesOf(idea).now && months.length > 1 ? months : []
}

// Every share that an idea shows, closed or open, and none that it doesn't: a rare one would give digits to all of
// them.
export const allSharesOf = (idea: Idea) => {
  const { now, before } = sharesOf(idea)
  return [
    ...[now, before].flatMap(shares => (shares ? [shares.did, shares.others] : [])),
    // The first sight is told of only where it misleads.
    ...(now && idea.test?.verdict === Verdict.ONLY_KEEN ? [now.allDid, now.rest] : []),
    ...monthsOf(idea).flatMap(({ reachedShare, othersReachedShare }) => [reachedShare, othersReachedShare]),
  ]
}

export const isReturn = ({ outcome }: Idea) => outcome?.kind.case === 'secondWeekReturn'

// What the comparison can't tell, where there is a difference to explain.
export const limitOf = (idea: Idea) => {
  const isAboutReturn = isReturn(idea)
  switch (idea.test?.verdict) {
    case Verdict.HOLDS_UP:
    case Verdict.NOT_THROUGHOUT:
      return isAboutReturn
        ? t`This can't tell whether it's what brought them back. They may have had another reason for both.`
        : t`This can't tell whether it's what led them there. They may have had another reason for both.`
    case Verdict.OTHER_WAY:
      return isAboutReturn
        ? t`This can't tell whether it's what kept them away. They may have had another reason for both.`
        : t`This can't tell whether it's what kept them from it. They may have had another reason for both.`
    default:
      return undefined
  }
}

// Why nobody at all counts for an idea about coming back, where more people wouldn't help. Pug is so new in the project
// that everybody still looks new, or all visitors come without cookies.
export const obstacleTo = (idea: Idea) => {
  const { test } = idea
  if (!test || !isReturn(idea) || test.verdict !== Verdict.NEEDS_MORE_PEOPLE) return undefined
  const start = tsToDate(test.countingStartTime)
  if (!start) return test.cookielessCount > 0n ? { is: 'cookieless' as const } : undefined
  // 14 days later the first who count have their second week behind them. A test looks at whole days, so it finds them
  // from the day after on.
  const answers = new Date(start.getTime() + 15 * DAY_MS)
  // What the row says is as old as the test, so its time decides. One early on that day can have found somebody.
  const tested = tsToDate(test.testTime)
  const isTooNew = test.arrivalCount === 0n && (!tested || answers > tested)
  return isTooNew ? { is: 'new' as const, start, answers } : undefined
}

// The same for the whole project, by the latest test of any idea about coming back. An older one can be from before the
// first people counted, or from before anybody accepted cookies.
export const obstacleHere = (ideas: Idea[]) => {
  const testMs = ({ test }: Idea) => tsToDate(test?.testTime)?.getTime() ?? 0
  const [latest] = ideas.filter(idea => isReturn(idea) && idea.test).sort((a, b) => testMs(b) - testMs(a))
  return latest && obstacleTo(latest)
}

// What a row says about such an idea.
export const OBSTACLE_LABELS = {
  new: msg`Can't be tested yet`,
  cookieless: msg`Can't be tested here`,
  early: msg`Tested too early`,
}

// Which of them it is. Once a new test could find somebody, the last one only came too early.
export const obstacleNow = (idea: Idea, here: ReturnType<typeof obstacleHere>, now: Date) => {
  if (!obstacleTo(idea)) return undefined
  const isGone = !here || (here.is === 'new' && startOfDay(here.answers) <= now)
  return isGone ? 'early' : here.is
}

// Below it nobody can say how many people an answer takes.
const ENOUGH_REACHED = 10n

// Whether too few came, or too few of them got there, to call what they did a share.
export const isEarly = ({ arrivalCount, reachedCount }: IdeaTest) =>
  arrivalCount < 100n || reachedCount < ENOUGH_REACHED

// How far an idea that needs more people has come.
export const waitingLine = (idea: Idea, now = new Date()) => {
  const { comparison, reachedCount = 0n } = idea.test ?? {}
  const isAboutReturn = isReturn(idea)
  const did = Number(comparison?.didCount ?? 0)
  // Some can have done it last week.
  if (!comparison || did === 0) {
    return isAboutReturn ? t`Nobody with their second week behind them has done it yet.` : t`Nobody did it so far.`
  }

  if (comparison.neededCount === 0n) {
    const soFar = isAboutReturn
      ? plural(did, { one: '# person did it so far.', other: '# people did it so far.' })
      : plural(did, { one: 'It was done in # visit so far.', other: 'It was done in # visits so far.' })
    if (reachedCount >= ENOUGH_REACHED) return soFar
    const why = isAboutReturn
      ? t`Too few came back to say how many it takes.`
      : t`Too few got there to say how many it takes.`
    return `${soFar}${sentenceGap()}${why}`
  }

  const needed = formatCount(Number(comparison.neededCount))
  const expected = tsToDate(comparison.expectedTime)
  if (expected && expected > now) {
    const day = fmtDate(expected)
    return isAboutReturn
      ? plural(did, {
          one: `# person did it so far, it takes about ${needed}, around ${day}.`,
          other: `# people did it so far, it takes about ${needed}, around ${day}.`,
        })
      : plural(did, {
          one: `It was done in # visit so far, it takes about ${needed}, around ${day}.`,
          other: `It was done in # visits so far, it takes about ${needed}, around ${day}.`,
        })
  }

  const soFar = isAboutReturn
    ? plural(did, {
        one: `# person did it so far, it takes about ${needed}.`,
        other: `# people did it so far, it takes about ${needed}.`,
      })
    : plural(did, {
        one: `It was done in # visit so far, it takes about ${needed}.`,
        other: `It was done in # visits so far, it takes about ${needed}.`,
      })
  if (expected) return soFar
  const pace = t`That's more than a year at this pace.`
  return `${soFar}${sentenceGap()}${pace}`
}

// How many get there whatever they do before, for the heading over all the ideas about it.
export const baseLine = (test: IdeaTest, isAboutReturn: boolean) => {
  const arrivals = Number(test.arrivalCount)
  if (isEarly(test)) {
    const reached = formatCount(Number(test.reachedCount))
    return isAboutReturn
      ? plural(arrivals, { one: `${reached} of # new person so far`, other: `${reached} of # new people so far` })
      : plural(arrivals, { one: `${reached} of # visit so far`, other: `${reached} of # visits so far` })
  }

  const { count, of: total } = outOf(Number(test.reachedCount) / arrivals)
  const of = formatCount(total)
  if (count === 0) {
    return isAboutReturn ? t`fewer than 1 of ${of} new people do` : t`fewer than 1 of ${of} visits do`
  }
  return isAboutReturn
    ? plural(count, { one: `# of ${of} new people does`, other: `# of ${of} new people do` })
    : plural(count, { one: `# of ${of} visits does`, other: `# of ${of} visits do` })
}
