import { isFieldSet } from '@bufbuild/protobuf'
import { timestampMs } from '@bufbuild/protobuf/wkt'
import {
  type Annotation,
  GoalOutcomeSchema,
  type TrafficSourceOutcome,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { MAX_GOALS } from '../settings/project/goals/goals.atoms'

// How many of a note's visitors did one thing within a day.
export interface Done {
  // Undefined where the note gives no count: an older one, say, or one whose count failed.
  did?: number
  counted: number
  // Whether some still have time to do it.
  running: boolean
}

export interface GoalCount extends Done {
  id: string
  name: string
  // Another once the goal has changed.
  etag: string
}

export type GoalVersion = Pick<GoalCount, 'id' | 'name' | 'etag'>

// What drew many visitors, and how many of them reached each goal, from the note pug wrote.
export interface Worked {
  note: Annotation
  visitors: number
  goals: GoalCount[]
  // How many took a next step, where that was counted: a surge's visitors, until the project had goals.
  did?: number
}

export const goalsOf = (outcome?: Pick<TrafficSourceOutcome, 'goals' | 'visitorCount'>): GoalCount[] => {
  // 0 where the count failed, though the note had visitors.
  if (!outcome?.visitorCount) return []
  return outcome.goals.map(goal => ({
    id: goal.goalId,
    name: goal.displayName,
    etag: goal.goalEtag,
    // Unset where pug can't tell, and nobody is something else.
    did: isFieldSet(goal, GoalOutcomeSchema.field.visitorCount) ? Number(goal.visitorCount) : undefined,
    counted: Number(outcome.visitorCount),
    running: goal.pendingVisitorCount > 0n,
  }))
}

// Pug counts again for as long as a note's visitors keep coming, so its end tells how new its count is.
const endOf = ({ note: { endTime } }: Worked) => (endTime ? timestampMs(endTime) : 0)

// The goals that were counted, each as the newest count has it, and the one to go by: the one that was picked, or the
// first until one is, and once that one is gone. No more than a project has at a time, those of the newest count first,
// or a project that changed its goals would get a column for every one it ever had.
export const goalsIn = (rows: Worked[], picked?: string) => {
  const newest = new Map<string, GoalVersion>()
  for (const { goals } of rows.toSorted((a, b) => endOf(b) - endOf(a))) {
    for (const { id, name, etag } of goals) if (!newest.has(id)) newest.set(id, { id, name, etag })
  }
  const goals = [...newest.values()].slice(0, MAX_GOALS)
  return { goals, by: goals.some(({ id }) => id === picked) ? picked : goals[0]?.id }
}

// The one that brought the most people to the goal first. Not the highest share: a post that 900 people follow and 45 act
// on did more than one that 20 follow and 5 act on. Those from before the project had goals come after, the most next
// steps first, since a next step can be any of many things.
export const rankBy = <Row extends Worked>(rows: Row[], goal?: string) => {
  const reached = ({ goals }: Row) => goals.find(({ id }) => id === goal)?.did ?? -1
  const stepped = ({ did }: Row) => did ?? -1
  return rows.toSorted((a, b) => reached(b) - reached(a) || stepped(b) - stepped(a) || b.visitors - a.visitors)
}

// The share that did it, or 'few' where a handful more or less would change it: under 100 visitors, and under 10 who did.
export const shareOf = ({ did, counted }: Done) => {
  if (did === undefined) return undefined
  if (counted < 100 && did < 10) return 'few'
  const percent = (100 * did) / counted
  return percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`
}
