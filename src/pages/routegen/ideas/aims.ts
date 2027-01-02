import type { MessageInitShape } from '@bufbuild/protobuf'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Idea, OutcomeSchema } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { eventKey, sameEvent } from '../goals/same-event'
import { pileOf } from './piles'
import { areMostlyCookieless } from './verdicts'

interface GoalLike {
  event?: EventFilter
}

// What somebody wants more of: people who come back, or who reach a goal or do any other event.
export interface Aim<Goal> {
  key: string
  // What they do then, or nothing where they come back.
  event?: EventFilter
  // The goal with that event.
  goal?: Goal
  ideas: Idea[]
}

const RETURN = 'return'

/**
 * What the browser keeps of a key. That has the values of an event's filters in it, which can be anything, and what is
 * kept outlives a sign-out. Two keys can have the same digest, and then the page opens with the wrong one.
 */
export const digestOf = (key: string) => {
  let digest = 0
  for (let at = 0; at < key.length; at++) digest = (Math.imul(digest, 31) + key.charCodeAt(at)) | 0
  return digest
}

export const aimOf = <Goal extends GoalLike>(event: EventFilter | undefined, goals: Goal[]): Aim<Goal> => ({
  key: event ? eventKey(event) : RETURN,
  event,
  goal: goals.find(goal => sameEvent(goal.event, event)),
  ideas: [],
})

/**
 * Another one for every choice, and after every test. An element that says what the ideas come to has it as its key, or
 * a page translator would leave the words from before.
 */
export const saidKey = ({ key, ideas }: Aim<unknown>) =>
  [key, ...ideas.map(({ id, test }) => `${id} ${test?.testTime?.seconds}`)].join()

/** The same as the server has it, for what an idea says and for who got there. */
export const outcomeOf = ({ event }: Aim<unknown>): MessageInitShape<typeof OutcomeSchema> => ({
  kind: event ? { case: 'sameDayEvent', value: { event } } : { case: 'secondWeekReturn', value: {} },
})

// Coming back, then each goal in the order of the goals, then any other event that an idea is about, each with the ideas
// about it. Without coming back where pug can't recognize anybody, unless an idea is about that.
export const aimsOf = <Goal extends GoalLike>(ideas: Idea[], goals: Goal[], canComeBack = true) => {
  const aims = new Map<string, Aim<Goal>>()
  const have = (event?: EventFilter) => {
    const aim = aimOf(event, goals)
    const known = aims.get(aim.key)
    if (!known) aims.set(aim.key, aim)
    return known ?? aim
  }

  // A newer server's can be about something that this build has no words for.
  const known = ideas.flatMap(idea => (idea.outcome?.kind.case ? { idea, to: idea.outcome.kind } : []))
  if (canComeBack || known.some(({ to }) => to.case === 'secondWeekReturn')) have()
  for (const { event } of goals) if (event) have(event)
  for (const { idea, to } of known) have(to.case === 'sameDayEvent' ? to.value.event : undefined).ideas.push(idea)
  return [...aims.values()]
}

/** What of it stands as a choice. For who may only look, those with ideas: the others can lead to writing the first. */
export const choicesOf = <Goal>(aims: Aim<Goal>[], canWrite: boolean) =>
  canWrite ? aims : aims.filter(({ ideas }) => ideas.length > 0)

/** The first of these ideas that there still is, and what it is about. */
export const linkedIn = <Goal>(aims: Aim<Goal>[], ids: string[]) =>
  ids.flatMap(id => aims.filter(({ ideas }) => ideas.some(idea => idea.id === id)).map(aim => ({ id, aim }))).at(0)

// The one the page opens with: what it was left with, or else what it has the most to say about. That isn't coming back
// where pug would know hardly anybody again. What a new idea is about can't be its result as well, so that goes only where
// there is nothing else.
export const startAim = <Goal>(
  aims: Aim<Goal>[],
  { last, isApp, except }: { last?: number; isApp: boolean; except?: EventFilter },
) => {
  const others = aims.filter(({ event }) => !event || !sameEvent(event, except))
  const from = others.length > 0 ? others : aims
  const byUse = isApp ? from[0] : from.find(({ goal }) => goal)
  return (
    from.find(({ key }) => digestOf(key) === last) ??
    from.find(({ ideas }) => ideas.some(idea => pileOf(idea) === 'worth')) ??
    from.find(({ ideas }) => ideas.length > 0 && !areMostlyCookieless(ideas)) ??
    byUse ??
    from.at(0)
  )
}
