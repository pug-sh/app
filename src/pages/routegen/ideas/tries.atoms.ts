import { atom, type Getter } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import { type Idea, type Try, TryResult } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { ideasRPCAtom } from '@/api/rpc'
import { errorReason } from '@/lib/rpc-error'
import { changeIdeasAtom, type InProject, ideasAtom, projectAtom } from './ideas.atoms'
import { forgetFindAtom } from './searches.atoms'
import { runningFor, turnsFor } from './tries'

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

/** Whether nobody knows yet what a press came to. */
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

// What runs for the same after a press, by a list asked for once there is an answer. The answer itself can't say: it is
// about one idea, and from before whatever a colleague has done since.
const findRunningAtom = atom(null, async (get, set, idea: Idea, project: InProject) => {
  await set(changeIdeasAtom, project)
  const ideas = ideasIn(get, project)
  return { running: runningFor(idea, ideas), turns: turnsFor(idea, ideas) }
})

/**
 * Notes that somebody tries an idea from now on, which ends what is being tried for the same. It names that one by its
 * id, or none, as the page shows it: a colleague can have begun another since, whose weeks of counting would be over.
 * Then the server refuses.
 */
export const startTryAtom = atom(null, async (get, set, idea: Idea, shown?: string) => {
  const { id } = idea
  if (isBusy(get(resultsAtom).get(id))) return
  const project = get(projectAtom)
  const before = turnsFor(idea, ideasIn(get, project))
  set(settleAtom, id, { is: 'starting' })
  let refusal: unknown
  try {
    await get(ideasRPCAtom).startTry({ id, replacedTryId: shown }, { headers: project.headers })
    trackFeature({ featureId: 'ideas.try', featureName: 'Try an idea' })
  } catch (err) {
    console.error('Beginning to try an idea failed', err)
    if (errorReason(err) !== 'IDEA_TRY_RUNNING') {
      set(failAtom, id, project, err, before)
      return
    }
    refusal = err
  }

  const { running, turns } = await set(findRunningAtom, idea, project)
  let press: Press | undefined
  if (running?.idea.id !== id) {
    // The one that the page showed is still there where the list couldn't be read.
    if (running && running.attempt.id !== shown) press = { is: 'late', turns }
    else if (refusal) press = { is: 'failed', error: refusal, turns }
  }
  set(settleAtom, id, press)
})

/** Ends a try, and says whether nothing of the idea runs any more. Its answer stays, if it had one. */
export const stopTryAtom = atom(null, async (get, set, idea: Idea, attempt: Try) => {
  const { id } = idea
  if (isBusy(get(resultsAtom).get(id))) return false
  const project = get(projectAtom)
  const before = turnsFor(idea, ideasIn(get, project))
  set(settleAtom, id, { is: 'stopping' })
  try {
    await get(ideasRPCAtom).stopTry({ id, tryId: attempt.id }, { headers: project.headers })
    if (attempt.result === TryResult.UNSPECIFIED) {
      trackFeature({ featureId: 'ideas.stop_try', featureName: 'Stop trying an idea' })
    } else {
      trackFeature({ featureId: 'ideas.finish_try', featureName: 'Finish trying an idea' })
    }
  } catch (err) {
    console.error('Ending a try failed', err)
    set(failAtom, id, project, err, before)
    return false
  }

  const { running, turns } = await set(findRunningAtom, idea, project)
  const isRunning = running?.idea.id === id
  // A colleague can have stopped this one, and begun it anew.
  const isAnew = isRunning && running.attempt.id !== attempt.id
  set(settleAtom, id, isAnew ? { is: 'late', turns } : undefined)
  return !isRunning
})
