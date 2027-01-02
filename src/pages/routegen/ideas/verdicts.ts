import { isFieldSet } from '@bufbuild/protobuf'
import type { Timestamp } from '@bufbuild/protobuf/wkt'
import { plural, t } from '@lingui/core/macro'
import {
  type Comparison,
  ComparisonSchema,
  type Idea,
  type IdeaTest,
  type Search,
  type Try,
  Verdict,
} from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { fmtDate, startOfDay } from '@/lib/date-presets'
import { formatCount, sentenceGap } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import type { Aim } from './aims'

export const DAY_MS = 24 * 60 * 60 * 1000

export interface Shares {
  // Of those who did it and have others like them, and of these others.
  did: number
  others: number
  // Of all who did it, and of everybody else, which is what one sees at first sight.
  allDid: number
  rest: number
}

/** None while there are too few people to say. */
export const sharesIn = (comparison?: Comparison): Shares | undefined =>
  comparison && isFieldSet(comparison, ComparisonSchema.field.reachedShare)
    ? {
        did: comparison.reachedShare,
        others: comparison.othersReachedShare,
        allDid: comparison.didReachedShare,
        rest: comparison.restReachedShare,
      }
    : undefined

// None are shown where they would only look like an answer: with too few people, whatever lies between them could be
// chance, and where Pug can't tell, a second comparison contradicts them.
const isAnswer = (verdict: Verdict) => verdict !== Verdict.NEEDS_MORE_PEOPLE && verdict !== Verdict.CANNOT_TELL

// The shares that are shown, and those from before the idea was written down.
export const sharesOf = ({ test }: Idea) =>
  test && isAnswer(test.verdict) ? { now: sharesIn(test.comparison), before: sharesIn(test.earlierComparison) } : {}

/** What a comparison came to: of everybody in an idea's test, or of those who came since somebody began to try it. */
export interface Found {
  verdict: Verdict
  comparison?: Comparison
}

/** The shares that are shown of one. */
export const sharesShown = ({ verdict, comparison }: Found) => (isAnswer(verdict) ? sharesIn(comparison) : undefined)

// Of everybody a test looked at, those who did it. Once they are enough, its comparison is about those alone who came after
// the idea was written down, with the others in a second one. That one stays from an older test where all came after it.
const partsOf = ({ createTime, test }: Idea) => {
  const first = tsToDate(test?.firstArrivalTime)
  const written = tsToDate(createTime)
  const before = first && written && written > first ? test?.earlierComparison : undefined
  return [test?.comparison, before].filter(part => part !== undefined)
}

// The numbers stay while newer tests aren't clear. Once they are this old, they say when they are from. What pug found
// by itself is tested once a week, and a week can take some hours longer.
export const OLD_MS = 9 * DAY_MS

// How much older the last clear numbers are than those of who came, which every test counts anew.
const lagOf = ({ test }: Idea) => {
  const [tested, compared] = [tsToDate(test?.testTime), tsToDate(test?.comparisonTime)]
  return tested && compared ? tested.getTime() - compared.getTime() : 0
}

// A part of them by the last clear numbers, over all who came. Unknown once those are old.
const shareOf = (idea: Idea, all: bigint | undefined, count: (part: Comparison) => number) => {
  const parts = partsOf(idea)
  if (!all || parts.length === 0 || lagOf(idea) > OLD_MS) return undefined
  return Math.min(1, parts.reduce((sum, part) => sum + count(part), 0) / Number(all))
}

// Of everybody that a test looked at. Nothing in one from before pug stored that.
const countedIn = ({ test }: Idea) =>
  test && test.didCount > 0n && test.arrivalCount > 0n ? Number(test.didCount) / Number(test.arrivalCount) : undefined

/**
 * About how many of all who come do it, for the order of things and for what most do. Those hold for a few nights that
 * settle nothing, or a reason would come and go with them.
 */
export const usuallyDo = (idea: Idea) =>
  countedIn(idea) ?? shareOf(idea, idea.test?.arrivalCount, ({ didCount }) => Number(didCount))

/** How many of all who come do it, to be told as a number: only where one test has counted both. */
export const doNow = (idea: Idea) => countedIn(idea) ?? (lagOf(idea) === 0 ? usuallyDo(idea) : undefined)

/** About how many of those who reached what an idea is about had done it before. */
export const reachedAfter = (idea: Idea) =>
  shareOf(idea, idea.test?.reachedCount, ({ didCount, didReachedShare }) => Number(didCount) * didReachedShare)

// The months that its shares are made of. A single one is all of it.
export const monthsOf = (idea: Idea) => {
  const months = idea.test?.comparison?.months ?? []
  return sharesOf(idea).now && months.length > 1 ? months : []
}

// The first sight is told of only where it misleads.
const firstSightOf = (shares?: Shares, verdict?: Verdict) =>
  shares && verdict === Verdict.ONLY_KEEN ? [shares.allDid, shares.rest] : []

// Every share that an idea shows, closed or open, and none that it doesn't: a rare one would give digits to all of
// them.
export const allSharesOf = (idea: Idea, attempt?: Try) => {
  const { now, before } = sharesOf(idea)
  const since = attempt && sharesShown(attempt)
  return [
    ...[now, before, since].flatMap(shares => (shares ? [shares.did, shares.others] : [])),
    ...firstSightOf(now, idea.test?.verdict),
    ...firstSightOf(since, attempt?.verdict),
    ...monthsOf(idea).flatMap(({ reachedShare, othersReachedShare }) => [reachedShare, othersReachedShare]),
  ]
}

/** Whether all they lack is people, or a first test. */
export const isTooEarly = (ideas: Idea[]) =>
  ideas.every(({ test }) => !test || test.verdict === Verdict.NEEDS_MORE_PEOPLE)

export const isReturn = ({ outcome }: Pick<Idea | Search, 'outcome'>) => outcome?.kind.case === 'secondWeekReturn'

// What a comparison can't tell, where there is a difference to explain: that of an idea's test, or of a try.
export const limitOf = (idea: Idea, found: Found | undefined = idea.test) => {
  const isAboutReturn = isReturn(idea)
  switch (found?.verdict) {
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

// Who came, as a test counted them, or a search of pug's own.
type Counts = Pick<IdeaTest | Search, 'arrivalCount' | 'cookielessCount' | 'countingStartTime'>

// Why nobody at all counts for coming back, where more people wouldn't help. Pug is so new in the project that
// everybody still looks new, or all visitors come without cookies.
const whyNobody = ({ arrivalCount, cookielessCount, countingStartTime }: Counts, time?: Timestamp) => {
  const start = tsToDate(countingStartTime)
  if (!start) return cookielessCount > 0n ? { is: 'cookieless' as const } : undefined
  // 14 days later the first who count have their second week behind them. Pug looks at whole days, so it finds them
  // from the day after on.
  const answers = new Date(start.getTime() + 15 * DAY_MS)
  // What the page says is as old as that count, so its time decides. One early on that day can have found somebody.
  const counted = tsToDate(time)
  const isTooNew = arrivalCount === 0n && (!counted || answers > counted)
  return isTooNew ? { is: 'new' as const, start, answers } : undefined
}

export const obstacleTo = (idea: Idea) => {
  const { test } = idea
  if (!test || !isReturn(idea) || test.verdict !== Verdict.NEEDS_MORE_PEOPLE) return undefined
  return whyNobody(test, test.testTime)
}

type Tried = Pick<Aim<unknown>, 'ideas' | 'search'>

// What pug counted last about who comes back, in a test of an idea or in a search of its own. An older one can be from
// before the first people counted, or from before anybody accepted cookies.
const latestAboutReturn = ({ ideas, search }: Tried) => {
  const all = ideas
    .filter(isReturn)
    .flatMap(idea =>
      idea.test ? [{ counts: idea.test as Counts, time: idea.test.testTime, obstacle: obstacleTo(idea) }] : [],
    )
  if (search && isReturn(search)) {
    const time = search.searchTime
    all.push({ counts: search, time, obstacle: whyNobody(search, time) })
  }
  const ms = ({ time }: { time?: Timestamp }) => tsToDate(time)?.getTime() ?? 0
  return all.sort((a, b) => ms(b) - ms(a)).at(0)
}

// The same for the whole project.
export const obstacleHere = (tried: Tried) => latestAboutReturn(tried)?.obstacle

/** So many that pug would know again are enough to ask about, however few they are of all. */
export const ENOUGH_KNOWN = 300

/** Whether nearly all visitors come without cookies, so that pug would know hardly any of them again. */
export const isMostlyCookieless = (known: number, all: number) => known < ENOUGH_KNOWN && known * 10 < all

/** The same by what pug counted for coming back. */
export const areMostlyCookieless = (tried: Tried) => {
  const latest = latestAboutReturn(tried)
  // While pug is new in a project it counts nobody yet, with cookies or without.
  if (!latest || latest.obstacle?.is === 'new') return false
  const known = Number(latest.counts.arrivalCount)
  return isMostlyCookieless(known, known + Number(latest.counts.cookielessCount))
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
