import { clone } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { atom } from 'jotai'
import { type Idea, type Search, SearchSchema } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { ideasRPCAtom } from '@/api/rpc'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { tsToDate } from '@/lib/timestamp'

// What pug tried by itself. Apart from the project's ideas, which the Goals page reads too.
interface ProjectSearches {
  projectId: string
  // One for each result that pug has looked into.
  searches: Search[]
  // Whether pug looks by itself here, so that a result without a search has its first one by tomorrow.
  searching: boolean
  // Whether the last request for them failed. Those from before it stay.
  failed: boolean
}

const resultAtom = atom<ProjectSearches | null>(null)
// Bumped by every load, so an answer asked for earlier can't land over a later one.
const generationAtom = atom(0)

// Paired with their project, so the next one never shows the last one's.
export const searchesAtom = atom(get => {
  const result = get(resultAtom)
  return result?.projectId === get(activeProjectAtom)?.id ? result : null
})

// An older server has taken over, or whoever looks may not see it any more. Nothing from before is left then.
const OVER = new Set([Code.Unimplemented, Code.PermissionDenied])

/** What stays of an earlier answer after a failure, if that was about the same project. */
export const leftOf = <Result extends { projectId: string }>(result: Result | null, projectId: string, err: unknown) =>
  result?.projectId === projectId && !(err instanceof ConnectError && OVER.has(err.code)) ? result : undefined

export const loadSearchesAtom = atom(null, async (get, set) => {
  const projectId = get(activeProjectAtom)?.id
  if (!projectId) return

  const generation = get(generationAtom) + 1
  set(generationAtom, generation)
  try {
    // The page waits for them, and has the project's own ideas to show without them.
    const options = { headers: get(projectHeaderAtom), timeoutMs: 10_000 }
    const { searches, searching } = await get(ideasRPCAtom).listSearches({}, options)
    if (get(generationAtom) !== generation) return
    set(resultAtom, { projectId, searches, searching, failed: false })
  } catch (err) {
    // An older server never looks by itself, and asking it again helps nobody.
    const failed = !(err instanceof ConnectError && err.code === Code.Unimplemented)
    if (failed) console.error('Loading what pug tried failed', err)
    if (get(generationAtom) !== generation) return
    const left = leftOf(get(resultAtom), projectId, err)
    const { searches = [], searching = false } = left ?? {}
    set(resultAtom, { projectId, searches, searching, failed })
    if (!left) set(wholesAtom, new Map())
  }
})

/**
 * Takes out something that pug found, once it was somebody's idea and is deleted. Pug doesn't have it any more until
 * its next search, but the page can, from before somebody wrote it down. So can an answer that is still on its way,
 * which doesn't count once they are asked for again.
 */
export const forgetFindAtom = atom(null, (get, set, id: string, projectId?: string) => {
  set(
    resultAtom,
    result =>
      result && {
        ...result,
        searches: result.searches.map(each => {
          const search = clone(SearchSchema, each)
          search.finds = search.finds.filter(find => find.id !== id)
          return search
        }),
      },
  )
  if (get(activeProjectAtom)?.id === projectId) void set(loadSearchesAtom)
})

// By their ids, those of them that were asked for with everything that their test says.
export const wholesAtom = atom<ReadonlyMap<string, Idea>>(new Map())

const testedMs = ({ test }: Idea) => tsToDate(test?.testTime)?.getTime() ?? 0

/**
 * Something that pug tried, with its months and systems, which a search leaves out. Only those of the same test, or they
 * would stand beside the numbers of another one.
 */
export const wholeOf = (find: Idea, wholes: ReadonlyMap<string, Idea>) => {
  const whole = wholes.get(find.id)
  return whole && testedMs(whole) === testedMs(find) ? whole : undefined
}

/** Asks for that, and says whether it came. */
export const loadWholeAtom = atom(null, async (get, set, find: Idea) => {
  const projectId = get(activeProjectAtom)?.id
  try {
    const { idea } = await get(ideasRPCAtom).get({ id: find.id }, { headers: get(projectHeaderAtom) })
    if (!idea) return false
    set(wholesAtom, wholes => {
      const there = wholes.get(find.id)
      return there && testedMs(there) > testedMs(idea) ? wholes : new Map(wholes).set(find.id, idea)
    })
    // Pug has looked again meanwhile, and all else that the page says is from before that.
    if (testedMs(idea) > testedMs(find) && get(activeProjectAtom)?.id === projectId) await set(loadSearchesAtom)
    return !!wholeOf(find, get(wholesAtom))
  } catch (err) {
    console.error('Reading what pug tried failed', err)
    return false
  }
})
