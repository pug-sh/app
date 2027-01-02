import { clone } from '@bufbuild/protobuf'
import { atom } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import { type Idea, IdeaSchema, type Try, TryResult } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { ideasRPCAtom } from '@/api/rpc'
import { errorReason } from '@/lib/rpc-error'
import { changeIdeasAtom, type InProject, loadIdeasAtom, projectAtom, takeOver } from './ideas.atoms'
import { forgetFindAtom } from './searches.atoms'
import { runningFor, runningTry } from './tries'

/** What a press came to that begins a try or ends one. */
export type Press =
  | { is: 'starting' | 'stopping' }
  // Nothing has changed since. What ran beside it, for the same, is known by its id.
  | { is: 'failed'; error: unknown; beside?: string }
  // A colleague was faster, and what runs is another one than the page showed.
  | { is: 'late'; beside: string }

// By the ideas' ids. Here and not on the page, since it takes up to a minute to begin one, which goes on while its page is
// left.
const resultsAtom = atom<ReadonlyMap<string, Press>>(new Map())
export const pressesAtom = atom(get => get(resultsAtom))

/** Whether the server hasn't answered a press yet. */
export const isBusy = (press?: Press) => press?.is === 'starting' || press?.is === 'stopping'

/** What the last press on an idea came to. That is over once another try runs for the same, or none any more. */
export const pressOf = (presses: ReadonlyMap<string, Press>, id: string, running?: string) => {
  const press = presses.get(id)
  return press && (!('beside' in press) || press.beside === running) ? press : undefined
}

const settleAtom = atom(null, (_get, set, id: string, press?: Press) =>
  set(resultsAtom, presses => {
    const next = new Map(presses)
    if (press) next.set(id, press)
    else next.delete(id)
    return next
  }),
)

// It throws only where the idea is gone, which takes the place on the page away where anything could be said about it.
const failAtom = atom(null, (_get, set, id: string, project: InProject, error: unknown, beside?: string) => {
  const isGone = errorReason(error) === 'IDEA_NOT_FOUND'
  set(settleAtom, id, isGone ? undefined : { is: 'failed', error, beside })
  if (isGone) set(forgetFindAtom, id, project.id)
  set(changeIdeasAtom, project)
  if (isGone) throw error
})

// What there is until the list comes again: this one runs, and nothing else for the same.
const begun = (started: Idea) => (ideas: Idea[]) => {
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

/**
 * Notes that somebody tries an idea from now on, which ends what is being tried for the same. The page knows of that one,
 * by this id, or of none. A colleague can have begun another since, whose weeks of counting would be over, so it looks
 * first, and begins nothing then.
 */
export const startTryAtom = atom(null, async (get, set, idea: Idea, running?: string) => {
  const { id } = idea
  if (isBusy(get(resultsAtom).get(id))) return
  const project = get(projectAtom)
  set(settleAtom, id, { is: 'starting' })
  try {
    const { ideas, error } = await set(loadIdeasAtom)
    if (!ideas) throw error
    const now = runningFor(idea, ideas)
    if (now && now.attempt.id !== running) {
      set(settleAtom, id, now.idea.id === id ? undefined : { is: 'late', beside: now.attempt.id })
      return
    }
    const { idea: started } = await get(ideasRPCAtom).startTry({ id }, { headers: project.headers })
    trackFeature({ featureId: 'ideas.try', featureName: 'Try an idea' })
    set(settleAtom, id)
    set(changeIdeasAtom, project, started && begun(started))
  } catch (err) {
    console.error('Beginning to try an idea failed', err)
    set(failAtom, id, project, err, running)
  }
})

/** Ends a try, and says whether nothing of the idea runs any more. Its answer stays, if it had one. */
export const stopTryAtom = atom(null, async (get, set, idea: Idea, attempt: Try) => {
  const { id } = idea
  if (isBusy(get(resultsAtom).get(id))) return false
  const project = get(projectAtom)
  set(settleAtom, id, { is: 'stopping' })
  try {
    const request = { id, tryId: attempt.id }
    const { idea: stopped } = await get(ideasRPCAtom).stopTry(request, { headers: project.headers })
    if (attempt.result === TryResult.UNSPECIFIED) {
      trackFeature({ featureId: 'ideas.stop_try', featureName: 'Stop trying an idea' })
    } else {
      trackFeature({ featureId: 'ideas.finish_try', featureName: 'Finish trying an idea' })
    }
    // A colleague can have stopped this one, and begun it anew.
    const anew = stopped && runningTry(stopped)
    set(settleAtom, id, anew && { is: 'late', beside: anew.id })
    set(changeIdeasAtom, project, takeOver('tries', stopped))
    return !anew
  } catch (err) {
    console.error('Ending a try failed', err)
    set(failAtom, id, project, err, attempt.id)
    return false
  }
})
