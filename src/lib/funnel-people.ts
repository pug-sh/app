import { clone, fromJson, type MessageInitShape, toJson } from '@bufbuild/protobuf'
import {
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type {
  ProfileListFunnelConditionSchema,
  ProfileListFunnelCounts,
} from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { isOthersBreakdown } from '@/pages/routegen/insights/helpers'
import { toProtoTimeRange } from './timestamp'

const SIDES = ['completed', 'before', 'never'] as const

/**
 * Whom of a funnel a list has, as one of its steps tells them apart: who completed it, who dropped off before it, or who
 * never got to it, which is about the step that a split goes by.
 */
export type FunnelSide = (typeof SIDES)[number]

/** The people that a funnel counts on one side of a step, so its query is the chart's own, whole. */
export interface FunnelPeople {
  spec: InsightQuerySpec
  side: FunnelSide
  // Counted from 1.
  step: number
  // The values of one part of a split. Without them it is about all parts together.
  part?: Record<string, string>
}

/** How many people a chart counts, and how many of them no list has. */
export type PeopleCounts = Omit<ProfileListFunnelCounts, 'count' | '$typeName' | '$unknown'>

/** What a list says of its chart. It is kept with the rows it came with, since only their first page has the counts. */
export interface CountedPeople {
  // The funnel, and how many people or tries it counts. None for a user flow.
  funnel?: FunnelPeople & { count: number }
  counts: PeopleCounts
  // How many there are to list, unless filters narrow the list further: the counts leave those out.
  listable?: number
}

/** The step whose events a split's values come from, counted from 1. */
export const splitStepOf = ({ breakdowns, breakdownStep }: InsightQuerySpec) =>
  breakdowns.length > 0 ? breakdownStep || 1 : 1

/** The steps that a list can be about, counted from 1. Whoever is in a part of a split got to the step it goes by. */
export const stepsOf = ({ spec, side, part }: Omit<FunnelPeople, 'step'>) => {
  const splitStep = splitStepOf(spec)
  if (side === 'never') return splitStep > 1 && splitStep < spec.events.length && !part ? [splitStep] : []
  const first = (part ? splitStep : 1) + (side === 'before' ? 1 : 0)
  return spec.events.map((_, index) => index + 1).filter(step => step >= first)
}

// By the furthest step that somebody got to.
const boundsOf = ({ side, step }: FunnelPeople) => {
  if (side === 'completed') return { minStep: step }
  return side === 'before' ? { minStep: step - 1, maxStep: step - 1 } : { maxStep: step - 1 }
}

export const funnelCondition = (
  people: FunnelPeople,
  range: { from: Date; to: Date },
): MessageInitShape<typeof ProfileListFunnelConditionSchema> => ({
  spec: people.spec,
  timeRange: toProtoTimeRange(range),
  ...boundsOf(people),
  breakdown: people.part,
})

/** The same people of a chart that counts bots too, or doesn't. */
export const withBots = <T extends Pick<FunnelPeople, 'spec'>>(people: T, includeBots: boolean): T => {
  const spec = clone(InsightQuerySpecSchema, people.spec)
  spec.includeBots = includeBots
  return { ...people, spec }
}

/** For an address, which can say more of a funnel than Insights has controls for. */
export const writeFunnelPeople = ({ spec, ...people }: FunnelPeople) =>
  JSON.stringify({ ...people, spec: toJson(InsightQuerySpecSchema, spec, { enumAsInteger: true }) })

const isPartOf = ({ breakdowns }: InsightQuerySpec, part: unknown): part is Record<string, string> => {
  if (!part || typeof part !== 'object') return false
  const values = Object.entries(part)
  return (
    breakdowns.length > 0 &&
    values.length === breakdowns.length &&
    breakdowns.every(({ property }) =>
      values.some(([name, value]) => name === property && typeof value === 'string'),
    ) &&
    !isOthersBreakdown(part as Record<string, string>)
  )
}

/** What an address says, or undefined where no list has that. */
export const readFunnelPeople = (raw: string | null): FunnelPeople | undefined => {
  if (!raw) return undefined
  try {
    const { spec: json, side, step, part } = JSON.parse(raw)
    const spec = fromJson(InsightQuerySpecSchema, json, { ignoreUnknownFields: true })
    if (spec.insightType !== InsightType.FUNNEL || !SIDES.includes(side)) return undefined
    if (part !== undefined && !isPartOf(spec, part)) return undefined
    const people = { spec, side, step, ...(part && { part }) }
    return stepsOf(people).includes(step) ? people : undefined
  } catch {
    return undefined
  }
}
