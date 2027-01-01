import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import { themeRevisionAtom } from '@/data/theme.atoms'
import type { NameOf } from '@/lib/saved-events'
import { overTimeOf } from './funnel-points'
import type { resultFor } from './helpers'

export type FunnelAnswer = Pick<
  ReturnType<typeof resultFor>,
  'result' | 'spec' | 'granularity' | 'coveredRange' | 'counted'
>

/** A funnel over time, from an answer that has one: its question asked for it, and the server knows them. */
export const useOverTime = (answer: FunnelAnswer | undefined, timeZone: string, nameOf: NameOf) => {
  // Its lines have the theme's colors.
  const themeRevision = useAtomValue(themeRevisionAtom)
  // A tile has the parts of its answer, not the whole.
  const { result, spec, granularity, coveredRange: range, counted }: Partial<FunnelAnswer> = answer ?? {}
  return useMemo(() => {
    if (result?.case !== 'funnel' || !spec?.includePoints || !granularity) return undefined
    const kinds = spec.events.map(({ event }) => event?.kind ?? '')
    return overTimeOf(result.value, { kinds, nameOf, granularity, timeZone, range, counted })
  }, [result, spec, granularity, range, counted, timeZone, nameOf, themeRevision])
}
