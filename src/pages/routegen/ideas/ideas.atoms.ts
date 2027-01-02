import { clone, type MessageInitShape } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { atom, type ExtractAtomValue } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import type { EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { type Idea, IdeaSchema, type OutcomeSchema } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { ideasRPCAtom } from '@/api/rpc'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { tsToDate } from '@/lib/timestamp'
import { choiceOf, goalName } from '../goals/goal-event'
import { createGoalAtom, updateGoalAtom } from '../goals/goals.atoms'
import { forgetFindAtom, leftOf } from './searches.atoms'

interface ProjectIdeas {
  projectId: string
  // Null until the server has answered.
  ideas: Idea[] | null
  // When the server's job that tests ideas, each project's in its own night, began its last run that worked, or null when
  // none has. It says whether ideas are tested at night at all, and not when one of them was: that is in its own test.
  nightlyTest: Date | null
  // Whether the server can note that somebody tries one. An older one can't.
  canTry: boolean
  // Whether the server knows ideas. One of another origin that doesn't fails the CORS preflight, and reads as failed.
  available: boolean
  // Whether the last request for them failed. The ones from before it stay.
  failed: boolean
}

const resultAtom = atom<ProjectIdeas | null>(null)
// Bumped by every load, so an answer asked for earlier can't land over a later one.
const generationAtom = atom(0)
// The last load. Whoever waits for an earlier one waits for this one, since the answer to theirs isn't taken in.
const lastLoadAtom = atom<Promise<void>>(Promise.resolve())

// Paired with their project, so the next one never shows the last one's.
export const ideasAtom = atom(get => {
  const result = get(resultAtom)
  return result?.projectId === get(activeProjectAtom)?.id ? result : null
})

const readIdeasAtom = atom(null, async (get, set, projectId: string) => {
  const generation = get(generationAtom) + 1
  set(generationAtom, generation)
  try {
    const answer = await get(ideasRPCAtom).list({}, { headers: get(projectHeaderAtom) })
    if (get(generationAtom) !== generation) return get(lastLoadAtom)
    const { ideas, supportsTries: canTry } = answer
    const nightlyTest = tsToDate(answer.nightlyTestTime)
    set(resultAtom, { projectId, ideas, nightlyTest, canTry, available: true, failed: false })
  } catch (err) {
    const available = !(err instanceof ConnectError && err.code === Code.Unimplemented)
    if (available) console.error('Loading the ideas failed', err)
    if (get(generationAtom) !== generation) return get(lastLoadAtom)
    const { ideas = null, nightlyTest = null, canTry = false } = leftOf(get(resultAtom), projectId, err) ?? {}
    set(resultAtom, { projectId, ideas, nightlyTest, canTry, available, failed: available })
  }
})

/** Reads the list. Whoever waits for it has the newest one then, also where that was asked for later. */
export const loadIdeasAtom = atom(null, (get, set) => {
  const projectId = get(activeProjectAtom)?.id
  if (!projectId) return undefined
  const loading = set(readIdeasAtom, projectId)
  set(lastLoadAtom, loading)
  return loading
})

/** The project a request goes to. Another can be open by the time that it answers, or that the next one goes out. */
export const projectAtom = atom(get => ({ id: get(activeProjectAtom)?.id, headers: get(projectHeaderAtom) }))
export type InProject = ExtractAtomValue<typeof projectAtom>

/** Takes in what a request changed, and reads the list again behind it, which can be waited for. */
export const changeIdeasAtom = atom(
  null,
  (get, set, project: InProject, change: (ideas: Idea[]) => Idea[] = ideas => ideas) => {
    if (get(activeProjectAtom)?.id !== project.id) return
    set(resultAtom, result =>
      result?.ideas && result.projectId === project.id ? { ...result, ideas: change(result.ideas) } : result,
    )
    return set(loadIdeasAtom)
  },
)

/**
 * Takes over the one field that an answer is about. It holds the whole idea as it was stored when that was asked for, and
 * the answer to something else can have come in since. Only in its place, since the idea can have been deleted meanwhile.
 */
export const takeOver =
  <Field extends 'displayName' | 'test'>(field: Field, answer?: Idea) =>
  (ideas: Idea[]) =>
    ideas.map(each => {
      if (each.id !== answer?.id) return each
      // Not a spread, which would leave behind what the unset fields read as.
      const idea = clone(IdeaSchema, each)
      idea[field] = answer[field]
      return idea
    })

// By their ids, the ideas being tested now, and those whose last test failed. Here and not on the page, since a test
// takes up to a minute and goes on while its page is left.
export type TestRun = 'running' | { failedAfter: number | undefined }
type TestRuns = ReadonlyMap<string, TestRun>
const runsAtom = atom<TestRuns>(new Map())
export const testRunsAtom = atom(get => get(runsAtom))

const testedAt = ({ test }: Idea) => tsToDate(test?.testTime)?.getTime()

// How an idea's test stands, if there is more to say than what the last one found. A failure is over once the idea has
// another test than it had before, since pug tests by itself too. Not a later one than the failure: that would hold the
// server's clock against the browser's.
export const runOf = (idea: Idea, runs: TestRuns) => {
  const run = runs.get(idea.id)
  return run === 'running' || (run && run.failedAfter === testedAt(idea)) ? run : undefined
}

const runTestAtom = atom(null, async (get, set, idea: Idea, project: InProject) => {
  const { id } = idea
  if (get(runsAtom).get(id) === 'running') return
  const settle = (run?: TestRun) =>
    set(runsAtom, runs => {
      const next = new Map(runs)
      if (run) next.set(id, run)
      else next.delete(id)
      return next
    })

  settle('running')
  try {
    const { idea: tested } = await get(ideasRPCAtom).test({ id }, { headers: project.headers })
    settle()
    set(changeIdeasAtom, project, takeOver('test', tested))
  } catch (err) {
    console.error('Testing an idea failed', err)
    settle({ failedAfter: testedAt(idea) })
    set(changeIdeasAtom, project)
  }
})

export const testIdeaAtom = atom(null, async (get, set, idea: Idea) => {
  trackFeature({ featureId: 'ideas.test', featureName: 'Test an idea' })
  await set(runTestAtom, idea, get(projectAtom))
})

type IdeaFields = {
  event: MessageInitShape<typeof EventFilterSchema>
  outcome: MessageInitShape<typeof OutcomeSchema>
}

// Writes an idea down, and tests it behind that. What comes back can be one the project has already, or had, with its
// test. An answer without it waits for the next list, which has it.
export const writeIdeaAtom = atom(null, async (get, set, fields: IdeaFields) => {
  const project = get(projectAtom)
  const { idea } = await get(ideasRPCAtom).create(fields, { headers: project.headers })
  trackFeature({ featureId: 'ideas.add', featureName: 'Add an idea' })
  if (!idea) {
    await set(changeIdeasAtom, project)
    return undefined
  }
  set(changeIdeasAtom, project, ideas => (ideas.some(({ id }) => id === idea.id) ? ideas : [idea, ...ideas]))
  if (!idea.test) void set(runTestAtom, idea, project)
  return idea
})

export const renameIdeaAtom = atom(null, async (get, set, { id }: Idea, displayName: string) => {
  const project = get(projectAtom)
  try {
    const { idea } = await get(ideasRPCAtom).update({ id, displayName }, { headers: project.headers })
    set(changeIdeasAtom, project, takeOver('displayName', idea))
  } catch (err) {
    // A refusal can mean that somebody else has deleted it.
    set(changeIdeasAtom, project)
    throw err
  }
  trackFeature({ featureId: 'ideas.rename', featureName: 'Rename an idea' })
})

export const deleteIdeaAtom = atom(null, async (get, set, { id }: Idea) => {
  const project = get(projectAtom)
  try {
    await get(ideasRPCAtom).delete({ id }, { headers: project.headers })
    set(forgetFindAtom, id, project.id)
    set(changeIdeasAtom, project, ideas => ideas.filter(each => each.id !== id))
  } catch (err) {
    set(changeIdeasAtom, project)
    throw err
  }
  trackFeature({ featureId: 'ideas.remove', featureName: 'Delete an idea' })
})

// Makes what people do in an idea a goal, under the idea's name: a new one, or in place of another in one write.
export const setAsGoalAtom = atom(null, async (_get, set, { event, displayName }: Idea, instead?: Goal) => {
  if (!event) return
  const goal = { displayName: displayName || goalName(choiceOf(event)), event }
  if (instead) await set(updateGoalAtom, instead, goal)
  else await set(createGoalAtom, goal)
  trackFeature({ featureId: 'ideas.set_goal', featureName: 'Set an idea as a goal' })
})
