import { isFieldSet } from '@bufbuild/protobuf'
import { timestampMs } from '@bufbuild/protobuf/wkt'
import {
  type Annotation,
  GoalOutcomeSchema,
  type TrafficSourceDetails,
  type TrafficSourceOutcome,
  TrafficSourceOutcomeSchema,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { MAX_GOALS } from '../settings/project/goals/goals.atoms'

// How many of a surge's visitors did one thing within a day of arriving.
export interface Done {
  // Undefined where the note gives no count: an older one, say, or one whose count failed.
  did?: number
  counted: number
  // Whether some still have time to do it.
  running: boolean
}

export interface SurgeGoal extends Done {
  id: string
  name: string
  // Another once the goal has changed.
  etag: string
}

export type GoalVersion = Pick<SurgeGoal, 'id' | 'name' | 'etag'>

// A site that sent far more visitors than usual, and how many of them took a next step, from the note pug wrote.
export interface Surge extends Done {
  note: Annotation
  site: string
  // Its campaign, or else the page most of its visitors landed on, unless that is the home page.
  about: string
  visitors: number
  // What it was counted by in place of a next step, once the project had goals.
  goals: SurgeGoal[]
}

const aboutOf = ({ campaign, landingPage }: TrafficSourceDetails) => {
  if (campaign?.utmCampaign) {
    const { utmCampaign, utmSource, utmMedium } = campaign
    const from = [utmSource, utmMedium].filter(Boolean).join(', ')
    return from ? `${utmCampaign} (${from})` : utmCampaign
  }
  const path = landingPage?.path ?? ''
  return path === '/' ? '' : path
}

const didOf = (outcome?: TrafficSourceOutcome) => {
  // 0 where the count failed, though the surge had visitors.
  if (!outcome?.visitorCount) return undefined
  // An unset count reads 0 off the message, so presence tells it from nobody.
  if (!isFieldSet(outcome, TrafficSourceOutcomeSchema.field.nextStepVisitorCount)) return undefined
  return Number(outcome.nextStepVisitorCount)
}

const goalsOf = (outcome?: TrafficSourceOutcome): SurgeGoal[] => {
  // As above, 0 where the count failed.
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

const surgeOf = (note: Annotation, source: TrafficSourceDetails): Surge => ({
  note,
  site: source.referrerDomain,
  about: aboutOf(source),
  visitors: Number(source.visitorCount),
  did: didOf(source.outcome),
  counted: Number(source.outcome?.visitorCount ?? 0),
  running: Number(source.outcome?.pendingVisitorCount ?? 0) > 0,
  goals: goalsOf(source.outcome),
})

const usuallyDid = ({ details }: Annotation) =>
  details.case === 'trafficSource' ? Number(details.value.outcome?.usualNextStepVisitorCount ?? 0) : 0

// Whether pug saw anyone take a next step on the site, in a surge or before one, and undefined where it never counted.
const sawSteps = (surges: Surge[]) => {
  if (surges.some(({ note, did = 0 }) => did > 0 || usuallyDid(note) > 0)) return true
  return surges.some(({ did }) => did !== undefined) ? false : undefined
}

// Pug counts a surge again for as long as it goes on, so its end tells how new its count is.
const endOf = ({ note: { endTime } }: Surge) => (endTime ? timestampMs(endTime) : 0)

// What the surges were counted by, each goal as the newest count has it. No more than a project has at a time, those of
// the newest count first, or a project that changed its goals would get a column for every one it ever had.
const goalsIn = (surges: Surge[]) => {
  const newest = new Map<string, GoalVersion>()
  for (const { goals } of surges.toSorted((a, b) => endOf(b) - endOf(a))) {
    for (const { id, name, etag } of goals) if (!newest.has(id)) newest.set(id, { id, name, etag })
  }
  return [...newest.values()].slice(0, MAX_GOALS)
}

// The one that brought the most people to the goal first. Not the highest share: a post that 900 people follow and 45 act
// on did more than one that 20 follow and 5 act on. The surges from before the project had goals come after those, the
// most next steps first, since a next step can be any of many things.
const rankBy = (surges: Surge[], goal?: string) => {
  const reached = ({ goals }: Surge) => goals.find(({ id }) => id === goal)?.did ?? -1
  const stepped = ({ did }: Surge) => did ?? -1
  return surges.toSorted((a, b) => reached(b) - reached(a) || stepped(b) - stepped(a) || b.visitors - a.visitors)
}

// By the goal that was picked. Until one is, and once that one is gone, by the first.
export const surgesOf = (notes: Annotation[], picked?: string) => {
  const surges = notes.flatMap(note =>
    note.details.case === 'trafficSource' ? [surgeOf(note, note.details.value)] : [],
  )
  const steps = sawSteps(surges)
  const goals = goalsIn(surges)
  const by = goals.some(({ id }) => id === picked) ? picked : goals[0]?.id
  // Where pug never saw a next step, none of a surge's visitors taking one says nothing about it.
  const told = steps ? surges : surges.map(surge => ({ ...surge, did: undefined }))
  return { surges: rankBy(told, by), goals, by, steps }
}

// The share that did it, or 'few' where a handful more or less would change it: under 100 visitors, and under 10 who did.
export const shareOf = ({ did, counted }: Done) => {
  if (did === undefined) return undefined
  if (counted < 100 && did < 10) return 'few'
  const percent = (100 * did) / counted
  return percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`
}
