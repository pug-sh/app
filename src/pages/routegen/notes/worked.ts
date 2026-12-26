import { isFieldSet } from '@bufbuild/protobuf'
import { timestampMs } from '@bufbuild/protobuf/wkt'
import {
  type Annotation,
  GoalOutcomeSchema,
  type TrafficSourceOutcome,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { formatPercent } from '@/lib/intl'
import { MAX_GOALS } from '../goals/goals.atoms'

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

// Ids of goals to go by, the most wanted first.
export type Wanted = (string | undefined)[]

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

// Every goal that was counted, each as the newest count has it, those of the newest count first.
const countedIn = (rows: Worked[]) => {
  const newest = new Map<string, GoalVersion>()
  for (const { goals } of rows.toSorted((a, b) => endOf(b) - endOf(a))) {
    for (const { id, name, etag } of goals) if (!newest.has(id)) newest.set(id, { id, name, etag })
  }
  return [...newest.values()]
}

const has = (goals: GoalVersion[], wanted?: string) => goals.some(({ id }) => id === wanted)

// The goals that have a column, and the one to go by: the first of those wanted that was counted, or else the first of
// all. That one always has a column, beside the newest others. No more than a project has at a time, or one that
// changed its goals would get a column for every goal it ever had.
export const goalsIn = (rows: Worked[], wanted: Wanted = []) => {
  const counted = countedIn(rows)
  const [by = counted[0]] = wanted.flatMap(goal => counted.filter(({ id }) => id === goal))
  const others = counted.filter(goal => goal !== by).slice(0, MAX_GOALS - 1)
  return { goals: counted.filter(goal => goal === by || others.includes(goal)), by }
}

// The first goal that has a column in both tables.
export const sharedGoal = (one: Worked[], other: Worked[]) => {
  const columns = [one, other].map(rows => goalsIn(rows).goals)
  return countedIn([...one, ...other]).find(({ id }) => columns.every(goals => has(goals, id)))?.id
}

// The one that brought the most people to the goal first. Not the highest share: a post that 900 people follow and 45
// act on did more than one that 20 follow and 5 act on. Those that counted the goal before it changed come after, since
// that may have been another event. Those from before the project had goals come last, the most next steps first, since
// a next step can be any of many things.
export const rankBy = <Row extends Worked>(rows: Row[], goal?: GoalVersion) => {
  const countOf = ({ goals }: Row) => goals.find(({ id }) => id === goal?.id)
  const reached = (row: Row) => countOf(row)?.did ?? -1
  const reachedAsItIs = (row: Row) => (countOf(row)?.etag === goal?.etag ? reached(row) : -1)
  const stepped = ({ did }: Row) => did ?? -1
  return rows.toSorted(
    (a, b) =>
      reachedAsItIs(b) - reachedAsItIs(a) ||
      reached(b) - reached(a) ||
      stepped(b) - stepped(a) ||
      b.visitors - a.visitors,
  )
}

// The share that did it, or 'few' where a handful more or less would change it: under 100 visitors, and under 10 who did.
export const shareOf = ({ did, counted }: Done) => {
  if (did === undefined) return undefined
  if (counted < 100 && did < 10) return 'few'
  const percent = (100 * did) / counted
  return percent > 0 && percent < 1 ? `<${formatPercent(1)}` : formatPercent(percent)
}
