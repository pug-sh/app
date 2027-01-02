import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { type Idea, type Try, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { resolveKind } from '@/lib/event-aliases'
import { aboutWhat } from '@/lib/listed-event'
import { tsToDate } from '@/lib/timestamp'
import { sameEvent } from '../goals/same-event'
import { type Aim, isFound } from './aims'
import { lastResult, runningTry } from './tries'
import { reachedAfter, sharesOf, usuallyDo } from './verdicts'

type Pile = 'worth' | 'notWorth' | 'open'

const PILES: Record<Verdict, Pile> = {
  [Verdict.UNSPECIFIED]: 'open',
  [Verdict.HOLDS_UP]: 'worth',
  [Verdict.ONLY_KEEN]: 'notWorth',
  [Verdict.NO_DIFFERENCE]: 'notWorth',
  [Verdict.OTHER_WAY]: 'notWorth',
  [Verdict.NOT_THROUGHOUT]: 'open',
  [Verdict.ALMOST_EVERYBODY]: 'notWorth',
  [Verdict.NEEDS_MORE_PEOPLE]: 'open',
  [Verdict.STOPPED_HOLDING_UP]: 'notWorth',
  [Verdict.CANNOT_TELL]: 'open',
}

export const pileOf = ({ test }: Idea) => (test ? PILES[test.verdict] : 'open')

// Why something isn't worth pushing. Most of these change nothing. But the cart or an order among them would cost the page
// its trust, so what a goal needs says so, and so does what nearly everybody does, or does on the way there.
export type Reason = 'same' | 'less' | 'usual' | 'step' | 'needed'

export interface Thing<Goal> {
  idea: Idea
  // The goal that it is itself.
  goal?: Goal
  // Whether pug tried it by itself, so that it isn't the project's to rename, delete or test.
  isFound: boolean
  pile: Pile
  reason?: Reason
  // The try that runs, or else the last one that had a result. With either it stands apart from the piles.
  trying?: Try
  tried?: Try
}

const ADDRESS = 2

// Names say the most, then what stands on a button or is a screen's name, and the address of a page the least.
const nameRank = ({ idea: { displayName, event }, goal }: Thing<unknown>) => {
  if (displayName || goal || !event || !aboutWhat(event)) return 0
  return resolveKind(event.kind) === 'page_view' ? ADDRESS : 1
}
const hasName = (thing: Thing<unknown>) => nameRank(thing) !== ADDRESS

const endedAt = ({ tried }: Thing<unknown>) => tsToDate(tried?.endTime)?.getTime() ?? 0

const isOnTheWay = (idea: Idea) => !!idea.test?.usualStep || (reachedAfter(idea) ?? 0) > 0.5

// Whether something is a goal, leads to another one, or is worth trying for something else than this.
const isNeeded = <Goal>(idea: Idea, event: EventFilter, aim: Aim<Goal>, aims: Aim<Goal>[]) => {
  // What isn't a goal is nothing that somebody needs.
  const others = aims.filter(other => other.key !== aim.key && (!other.event || other.goal))
  if (others.some(other => sameEvent(other.event, event))) return true
  // A server that looks by itself knows it of everything that people did, and not only of what was tried for a goal. It
  // names goals by their ids. One that is another event since keeps its id, but has no search here any more.
  const goalIds = [...idea.stepToGoalIds, ...idea.holdsUpForGoalIds]
  const isSaid = ({ key, search }: Aim<Goal>) => key !== aim.key && !!search && goalIds.includes(search.outcomeGoalId)
  if (idea.holdsUpForSecondWeekReturn || aims.some(isSaid)) return true
  return others.some(other =>
    other.ideas.some(
      each => sameEvent(each.event, event) && (pileOf(each) === 'worth' || (!!other.goal && isOnTheWay(each))),
    ),
  )
}

const reasonOf = <Goal>(idea: Idea, event: EventFilter, aim: Aim<Goal>, aims: Aim<Goal>[]): Reason => {
  if (isNeeded(idea, event, aim, aims)) return 'needed'
  if (idea.test?.verdict === Verdict.OTHER_WAY) return 'less'
  if (idea.test?.verdict === Verdict.ALMOST_EVERYBODY || (usuallyDo(idea) ?? 0) > 0.5) return 'usual'
  // What at least 8 in 10 of who got there had done. By half of them, as for another goal, most of the list would be kept.
  return idea.test?.usualStep ? 'step' : 'same'
}

const aheadBy = ({ idea }: Thing<unknown>) => {
  const { now } = sharesOf(idea)
  return now ? now.did - now.others : 0
}

// By the first of these numbers that isn't the same, the lowest first.
const by =
  <Item>(...ranks: ((item: Item) => number)[]) =>
  (a: Item, b: Item) =>
    ranks.reduce((order, rank) => order || rank(a) - rank(b), 0)

// What goes first is what the page shows large. So it begins with what is news: no step that nearly everybody takes on the
// way there, no address as long as there is a name, and no goal, which somebody has thought of already.
const byNews = by<Thing<unknown>>(
  ({ idea }) => Number(!!idea.test?.usualStep),
  thing => Number(!hasName(thing)),
  ({ goal }) => Number(!!goal),
  thing => -aheadBy(thing),
)
const byUse = by<Thing<unknown>>(nameRank, ({ idea }) => -(usuallyDo(idea) ?? 0))

/**
 * What the ideas about one aim come to, each pile in the order in which it is read, and apart from them what somebody is
 * trying and what was tried before.
 */
export const pilesOf = <Goal>(aim: Aim<Goal>, aims: Aim<Goal>[]) => {
  const things = aim.ideas.flatMap((idea): Thing<Goal>[] => {
    const { event } = idea
    if (!event) return []
    const pile = pileOf(idea)
    const goal = aims.find(each => each.goal && sameEvent(each.event, event))?.goal
    const trying = runningTry(idea)
    const tried = trying ? undefined : lastResult(idea)
    const reason = pile === 'notWorth' && !trying && !tried ? reasonOf(idea, event, aim, aims) : undefined
    return [{ idea, goal, isFound: isFound(aim, idea), pile, reason, trying, tried }]
  })
  const named = (name: Pile) => things.filter(({ pile, trying, tried }) => pile === name && !trying && !tried)
  return {
    trying: things.find(({ trying }) => trying),
    worth: named('worth').sort(byNews),
    notWorth: named('notWorth').sort(byUse),
    open: named('open').sort(byUse),
    tried: things.filter(({ tried }) => tried).sort(by(thing => -endedAt(thing))),
  }
}

/**
 * The few names of a pile that stand on the page, and how many more it has. The one shown large keeps its place. None of
 * them has a reason of its own, which its name can't do without. Where each has one, a few stand there with it, and of
 * many only their number.
 */
export const shortListOf = <Goal>(things: Thing<Goal>[], { most, large }: { most: number; large?: Thing<Goal> }) => {
  const plain = things.filter(({ reason }) => !reason || reason === 'same')
  if (plain.length === 0) return things.length > most ? { names: [], more: things.length } : undefined
  // What somebody has tried is known by its address too.
  const withName = plain.filter(thing => hasName(thing) || thing.tried)
  const few = (withName.length > 0 ? withName : plain).slice(0, most)
  const names = plain.filter(thing => few.includes(thing) || thing === large)
  return { names, more: things.length - names.length }
}
