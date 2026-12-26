import type { MessageInitShape } from '@bufbuild/protobuf'
import { type CallOptions, type Client, Code, ConnectError } from '@connectrpc/connect'
import { atom } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import type { EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { type Goal, type GoalsService, GoalView } from '@/api/genproto/shared/goals/v1/goals_pb'
import { goalsRPCAtom } from '@/api/rpc'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { sameEvent } from './same-event'

// The server's limit, which no proto says.
export const MAX_GOALS = 3

type ProjectGoals = {
  projectId: string
  // Null until the server has answered.
  goals: Goal[] | null
  // Whether the server knows goals. One of another origin that doesn't fails the CORS preflight, and reads as failed.
  available: boolean
  // Whether a goal without a count may still get one. If not, it couldn't be counted. After a read of the names alone it
  // may, since the goals' own page asks for the counts itself.
  counting: boolean
  // Whether the last request for them failed. The ones from before it stay.
  failed: boolean
}

const resultAtom = atom<ProjectGoals | null>(null)
// Bumped by every load, so an answer asked for earlier can't land over a later one.
const generationAtom = atom(0)

// Paired with their project, so the next one never shows the last one's.
export const goalsAtom = atom(get => {
  const result = get(resultAtom)
  return result?.projectId === get(activeProjectAtom)?.id ? result : null
})

const readGoalsAtom = atom(null, async (get, set, counted: boolean) => {
  const projectId = get(activeProjectAtom)?.id
  if (!projectId) return

  const generation = get(generationAtom) + 1
  set(generationAtom, generation)
  const isLatest = () => get(generationAtom) === generation
  const goalsRPC = get(goalsRPCAtom)
  const options = { headers: get(projectHeaderAtom) }

  const count = async () => {
    try {
      const { goals } = await goalsRPC.list({ view: GoalView.FULL }, options)
      if (isLatest()) set(resultAtom, { projectId, goals, available: true, counting: false, failed: false })
    } catch (err) {
      console.error('Counting the goals failed', err)
      if (isLatest()) set(resultAtom, named => named && { ...named, counting: false })
    }
  }

  try {
    const { goals } = await goalsRPC.list({ view: GoalView.BASIC }, options)
    if (!isLatest()) return
    // A count stays until the next one, unless what it counted has changed.
    const before = get(goalsAtom)?.goals ?? []
    const named = goals.map(goal => ({
      ...goal,
      counts: before.find(each => each.id === goal.id && sameEvent(each.event, goal.event))?.counts,
    }))
    const counting = goals.length > 0
    set(resultAtom, { projectId, goals: named, available: true, counting, failed: false })
    if (counted && counting) void count()
  } catch (err) {
    const available = !(err instanceof ConnectError && err.code === Code.Unimplemented)
    if (available) console.error('Loading the goals failed', err)
    // A page that only asks for the names doesn't show a failure, so it leaves none for the goals' own page to open with.
    if (!isLatest() || !counted) return
    const goals = get(goalsAtom)?.goals ?? null
    set(resultAtom, { projectId, goals, available, counting: false, failed: available })
  }
})

// Done once the names are in. Counting reads a month of events, so it goes on behind them.
export const loadGoalsAtom = atom(null, (_get, set) => set(readGoalsAtom, true))
// For a page that only asks which goals there are.
export const loadGoalNamesAtom = atom(null, (_get, set) => set(readGoalsAtom, false))

// Throws what the server refused with. Refused or not, the goals are asked for again before it is done: a refusal can
// mean that somebody else changed them.
const writeGoalsAtom = atom(
  null,
  async (get, set, send: (goalsRPC: Client<typeof GoalsService>, options: CallOptions) => Promise<unknown>) => {
    const projectId = get(activeProjectAtom)?.id
    try {
      await send(get(goalsRPCAtom), { headers: get(projectHeaderAtom) })
    } finally {
      if (get(activeProjectAtom)?.id === projectId) await set(loadGoalsAtom)
    }
  },
)

type GoalFields = { displayName: string; event: MessageInitShape<typeof EventFilterSchema> }

export const createGoalAtom = atom(null, async (_get, set, goal: GoalFields, suggested = false) => {
  await set(writeGoalsAtom, (goalsRPC, options) => goalsRPC.create(goal, options))
  if (suggested) trackFeature({ featureId: 'goals.suggestion', featureName: 'Add a suggested goal' })
  else trackFeature({ featureId: 'goals.add', featureName: 'Add a goal' })
})

// Sends only what changed, so the rest stays as somebody else may have left it.
export const updateGoalAtom = atom(null, async (_get, set, { id, etag }: Goal, changes: Partial<GoalFields>) => {
  await set(writeGoalsAtom, (goalsRPC, options) => goalsRPC.update({ id, etag, ...changes }, options))
  trackFeature({ featureId: 'goals.change', featureName: 'Change a goal' })
})

export const deleteGoalAtom = atom(null, async (_get, set, { id, etag }: Goal) => {
  await set(writeGoalsAtom, (goalsRPC, options) => goalsRPC.delete({ id, etag }, options))
  trackFeature({ featureId: 'goals.remove', featureName: 'Remove a goal' })
})
