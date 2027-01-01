import { fromJson, type MessageInitShape, toJson } from '@bufbuild/protobuf'
import { z } from 'zod'
import {
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  UserFlowNode_Role,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ProfileListPathConditionSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { pickedEvent } from '@/pages/routegen/insights/user-flow'
import { FLOW_MAX_HOPS, QUERY_LIMITS } from './query-limits'
import { toProtoTimeRange } from './timestamp'

const { UNSPECIFIED, MORE_STEPS, ARRIVED } = UserFlowNode_Role
const OTHERS = '$others'

/** A node of a flow of people: a step by its label, or what its role says. */
export interface PathNode {
  // The column, from 0.
  depth: number
  // As the server has it. With a role it means nothing.
  label: string
  role: UserFlowNode_Role
}

/**
 * Whether a request can name a step. By a property its name can be too long for one, as a page's address can. The
 * server counts characters, of which an emoji is one.
 */
export const canName = (step: string) => {
  const { length } = [...step]
  return length > 0 && length <= (QUERY_LIMITS.flowStepLength ?? Infinity)
}

/**
 * Whether a list can have the people of a node. Those of several steps together have none: of "(others)", of more steps
 * than there is room for, and of whoever has arrived.
 */
export const isListed = ({ label, role }: Pick<PathNode, 'label' | 'role'>) => {
  if (role === UNSPECIFIED) return label !== OTHERS && canName(label)
  return role !== MORE_STEPS && role !== ARRIVED
}

/** The people that a flow counts at one of its nodes, so its query is the chart's own, whole. */
export interface PathPeople {
  spec: InsightQuerySpec
  node: PathNode
  // Only those who went on to this one.
  next?: PathNode
  // Only those who did nothing after it or, in what led to an event, nothing before.
  ended?: boolean
}

const pathNodeShape = z
  .object({
    depth: z.int().min(0).max(FLOW_MAX_HOPS),
    label: z.string(),
    role: z.nativeEnum(UserFlowNode_Role),
  })
  .refine(isListed)
const placeShape = z
  .object({ node: pathNodeShape, next: pathNodeShape.optional(), ended: z.literal(true).optional() })
  .refine(({ node, next, ended }) => !next || (next.depth === node.depth + 1 && !ended))

export const pathCondition = ({ spec, node, next, ended = false }: PathPeople, range: { from: Date; to: Date }) =>
  ({ spec, timeRange: toProtoTimeRange(range), node, nextNode: next, ended }) satisfies MessageInitShape<
    typeof ProfileListPathConditionSchema
  >

/** For an address, which can say more of a flow than Insights has controls for. */
export const writePathPeople = ({ spec, ...place }: PathPeople) =>
  JSON.stringify({ ...place, spec: toJson(InsightQuerySpecSchema, spec, { enumAsInteger: true }) })

/** What an address says, or undefined where no list has that. */
export const readPathPeople = (raw: string | null): PathPeople | undefined => {
  if (!raw) return undefined
  try {
    const { spec: json, ...place } = JSON.parse(raw)
    const spec = fromJson(InsightQuerySpecSchema, json, { ignoreUnknownFields: true })
    if (spec.insightType !== InsightType.USER_FLOW || !pickedEvent(spec.userFlow)) return undefined
    return { spec, ...placeShape.parse(place) }
  } catch {
    return undefined
  }
}
