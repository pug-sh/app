import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useMemo } from 'react'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ensureSavedEventsAtom, savedEventsAtom } from '@/data/saved-events.atoms'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { eventNamer, hasSavedEvent } from '@/lib/saved-events'

/**
 * The project's saved events, for whoever needs them. Null until they are known, and `failed` where they can't be, as on
 * a server that has none.
 */
export const useSavedEvents = (isNeeded = true) => {
  const projectId = useAtomValue(activeProjectAtom)?.id
  const known = useAtomValue(savedEventsAtom)
  const ensure = useSetAtom(ensureSavedEventsAtom)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another project has others
  useEffect(() => {
    if (isNeeded) void ensure()
  }, [isNeeded, ensure, projectId])
  return { events: known?.events ?? null, failed: !!known && !known.events, retry: ensure }
}

/** Names a chart's events, by what is known of the project's saved ones and by the names that its answer has. */
export const useEventNamer = (answered?: Readonly<Record<string, string>>) => {
  const saved = useAtomValue(savedEventsAtom)?.events
  return useMemo(() => eventNamer(saved, answered), [saved, answered])
}

/** The same for a chart that can be the only one here with a saved event: it asks for the project's then. */
export const useChartNamer = (spec: InsightQuerySpec | undefined, answered?: Readonly<Record<string, string>>) => {
  useSavedEvents(hasSavedEvent(spec))
  return useEventNamer(answered)
}
