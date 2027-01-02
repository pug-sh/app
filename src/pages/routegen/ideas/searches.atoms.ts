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

export const loadSearchesAtom = atom(null, async (get, set) => {
  const projectId = get(activeProjectAtom)?.id
  if (!projectId) return

  const generation = get(generationAtom) + 1
  set(generationAtom, generation)
  try {
    const { searches, searching } = await get(ideasRPCAtom).listSearches({}, { headers: get(projectHeaderAtom) })
    if (get(generationAtom) !== generation) return
    set(resultAtom, { projectId, searches, searching, failed: false })
  } catch (err) {
    // An older server never looks by itself, and asking it again helps nobody.
    const failed = !(err instanceof ConnectError && err.code === Code.Unimplemented)
    if (failed) console.error('Loading what pug tried failed', err)
    if (get(generationAtom) !== generation) return
    const { searches = [], searching = false } = get(searchesAtom) ?? {}
    set(resultAtom, { projectId, searches, searching, failed })
  }
})

/**
 * Takes out something that pug found, once it was somebody's idea and is deleted. Pug doesn't have it any more until
 * its next search, but the page can, from before somebody wrote it down.
 */
export const forgetFindAtom = atom(null, (_get, set, id: string) =>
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
  ),
)

// By their ids, those of them that were asked for with everything that their test says.
export const wholesAtom = atom<ReadonlyMap<string, Idea>>(new Map())

const testedMs = ({ test }: Idea) => tsToDate(test?.testTime)?.getTime() ?? 0

/**
 * Something that pug tried, with its months and systems, which a search leaves out. Nothing as long as only older ones
 * are there.
 */
export const wholeOf = (find: Idea, wholes: ReadonlyMap<string, Idea>) => {
  const whole = wholes.get(find.id)
  return whole && testedMs(whole) >= testedMs(find) ? whole : undefined
}

/** Asks for that, and says whether it came. */
export const loadWholeAtom = atom(null, async (get, set, find: Idea) => {
  try {
    const { idea } = await get(ideasRPCAtom).get({ id: find.id }, { headers: get(projectHeaderAtom) })
    if (idea) set(wholesAtom, wholes => new Map(wholes).set(find.id, idea))
    return !!wholeOf(find, get(wholesAtom))
  } catch (err) {
    console.error('Reading what pug tried failed', err)
    return false
  }
})
