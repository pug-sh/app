import { clone } from '@bufbuild/protobuf'
import { atom, type Getter } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import { type Idea, IdeaSchema, type Try, TryResult } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { ideasRPCAtom } from '@/api/rpc'
import { errorReason } from '@/lib/rpc-error'
import { changeIdeasAtom, type InProject, ideasAtom, projectAtom, takeOver } from './ideas.atoms'
import { forgetFindAtom } from './searches.atoms'
import { runningFor, runningTry, turnsFor, turnsOf } from './tries'

/** What a press came to that begins a try or ends one. `turns` is how often that had happened for the same by then. */
export type Press =
  | { is: 'starting' | 'stopping' }
  | { is: 'failed'; error: unknown; turns: number }
  // A colleague was faster, and what runs is another one than the page showed.
  | { is: 'late'; turns: number }

// By the ideas' ids. Here and not on the page, since it takes up to a minute to begin one, which goes on while its page is
// left.
const resultsAtom = atom<ReadonlyMap<string, Press>>(new Map())
export const pressesAtom = atom(get => get(resultsAtom))

/** Whether the server hasn't answered a press yet. */
export const isBusy = (press?: Press) => press?.is === 'starting' || press?.is === 'stopping'

/** What the last press on an idea came to, unless something was begun or ended for the same since. */
export const pressOf = (presses: ReadonlyMap<string, Press>, id: string, turns: number) => {
  const press = presses.get(id)
  return press && (!('turns' in press) || press.turns === turns) ? press : undefined
}

const settleAtom = atom(null, (_get, set, id: string, press?: Press) =>
  set(resultsAtom, presses => {
    // What earlier ones came to is over with a new one.
    const next = new Map(isBusy(press) ? [...presses].filter(([, each]) => isBusy(each)) : presses)
    if (press) next.set(id, press)
    else next.delete(id)
    return next
  }),
)

// It throws only where the idea is gone, which takes the place on the page away where anything could be said about it.
const failAtom = atom(null, (_get, set, id: string, project: InProject, error: unknown, turns: number) => {
  const isGone = errorReason(error) === 'IDEA_NOT_FOUND'
  set(settleAtom, id, isGone ? undefined : { is: 'failed', error, turns })
  if (isGone) set(forgetFindAtom, id, project.id)
  set(changeIdeasAtom, project)
  if (isGone) throw error
})

// A project's ideas as the page has them, and none once another project is open.
const ideasIn = (get: Getter, { id }: InProject) => (get(projectAtom).id === id && get(ideasAtom)?.ideas) || []

// Whether a list that was asked for later came in before an answer, and knows what became of a try since.
const isBehind = (answer: Idea, ideas: Idea[]) =>
  ideas.some(each => each.id === answer.id && turnsOf(each) > turnsOf(answer))

const ended = (stopped?: Idea) => (ideas: Idea[]) =>
  stopped && isBehind(stopped, ideas) ? ideas : takeOver('tries', stopped)(ideas)

// What there is until the list comes again: this one runs, and nothing else for the same.
const begun = (started: Idea) => (ideas: Idea[]) => {
  if (isBehind(started, ideas)) return ideas
  const end = runningTry(started)?.startTime
  const all = ideas.map(each => {
    if (each.id === started.id || !runningFor(started, [each])) return each
    const idea = clone(IdeaSchema, each)
    for (const attempt of idea.tries) attempt.endTime ??= end
    return idea
  })
  // What pug had found is the project's own from now on.
  return all.some(({ id }) => id === started.id) ? takeOver('tries', started)(all) : [started, ...all]
}

// Nothing has begun, since another one runs than the page shows. The list says which.
const beLateAtom = atom(null, async (get, set, idea: Idea, project: InProject, error: unknown) => {
  await set(changeIdeasAtom, project)
  const ideas = ideasIn(get, project)
  const turns = turnsFor(idea, ideas)
  const running = runningFor(idea, ideas)?.idea
  const press: Press = running ? { is: 'late', turns } : { is: 'failed', error, turns }
  // By now it can be this very one, and then there is nothing to say.
  set(settleAtom, idea.id, running?.id === idea.id ? undefined : press)
})

/**
 * Notes that somebody tries an idea from now on, which ends what is being tried for the same. It names that one by its
 * id, or none, as the page shows it: a colleague can have begun another since, whose weeks of counting would be over.
 * Then the server refuses.
 */
export const startTryAtom = atom(null, async (get, set, idea: Idea, running?: string) => {
  const { id } = idea
  if (isBusy(get(resultsAtom).get(id))) return
  const project = get(projectAtom)
  const turns = turnsFor(idea, ideasIn(get, project))
  set(settleAtom, id, { is: 'starting' })
  try {
    const request = { id, replacedTryId: running }
    const { idea: started } = await get(ideasRPCAtom).startTry(request, { headers: project.headers })
    trackFeature({ featureId: 'ideas.try', featureName: 'Try an idea' })
    set(settleAtom, id)
    set(changeIdeasAtom, project, started && begun(started))
  } catch (err) {
    console.error('Beginning to try an idea failed', err)
    if (errorReason(err) === 'IDEA_TRY_RUNNING') await set(beLateAtom, idea, project, err)
    else set(failAtom, id, project, err, turns)
  }
})

/** Ends a try, and says whether nothing of the idea runs any more. Its answer stays, if it had one. */
export const stopTryAtom = atom(null, async (get, set, idea: Idea, attempt: Try) => {
  const { id } = idea
  if (isBusy(get(resultsAtom).get(id))) return false
  const project = get(projectAtom)
  const turns = turnsFor(idea, ideasIn(get, project))
  set(settleAtom, id, { is: 'stopping' })
  try {
    const request = { id, tryId: attempt.id }
    const { idea: stopped } = await get(ideasRPCAtom).stopTry(request, { headers: project.headers })
    if (attempt.result === TryResult.UNSPECIFIED) {
      trackFeature({ featureId: 'ideas.stop_try', featureName: 'Stop trying an idea' })
    } else {
      trackFeature({ featureId: 'ideas.finish_try', featureName: 'Finish trying an idea' })
    }
    set(changeIdeasAtom, project, ended(stopped))
    // A colleague can have stopped this one, and begun it anew.
    const isAnew = !!stopped && !!runningTry(stopped)
    set(settleAtom, id, isAnew ? { is: 'late', turns: turnsFor(idea, ideasIn(get, project)) } : undefined)
    return !isAnew
  } catch (err) {
    console.error('Ending a try failed', err)
    set(failAtom, id, project, err, turns)
    return false
  }
})
