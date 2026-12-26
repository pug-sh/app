import { useAtomValue, useStore } from 'jotai'
import type { Goal } from '@/api/genproto/shared/goals/v1/goals_pb'
import { annotationsAtom } from '@/data/annotations.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { useDebouncedQuery } from '@/hooks/use-debounced-query'
import { last3MonthsRange } from '@/lib/date-presets'
import { launchesOf } from '../notes/launches'
import { noteWindow } from '../notes/period'
import { surgesOf } from '../notes/surges'

// A goal keeps its id when it is edited, and a note whose days are over keeps what it counted before that.
const versionOf = ({ id, etag }: Pick<Goal, 'id' | 'etag'>) => `${id} ${etag}`

// Tells which goals the Notes page opens with people for, from its surges and an app's new content. None until the
// notes are read, nor where that fails.
export const useNotedGoals = (enabled: boolean) => {
  const store = useStore()
  const projectId = useAtomValue(activeProjectAtom)?.id ?? ''
  const { data } = useDebouncedQuery(
    projectId,
    async signal => {
      const { from, to } = noteWindow(last3MonthsRange())
      const notesWindow = { projectId, fromMs: from.getTime(), toMs: to.getTime(), all: true }
      const read = annotationsAtom(notesWindow)
      // No chart here would drop it later, and it would answer with these notes for as long as the tab is open.
      annotationsAtom.remove(notesWindow)
      // Held for as long as this waits for it, since it reads no further pages once it is let go.
      const release = store.sub(read, () => {})
      signal.addEventListener('abort', release)
      const { notes } = await store.get(read).finally(release)
      const worked = [...surgesOf(notes).surges, ...launchesOf(notes).launches]
      return new Set(worked.flatMap(({ goals }) => goals.filter(({ did }) => did).map(versionOf)))
    },
    { enabled, debounceMs: 0 },
  )
  return (goal: Goal) => !!data?.has(versionOf(goal))
}
