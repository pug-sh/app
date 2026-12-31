import { timestampMs } from '@bufbuild/protobuf/wkt'
import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useMemo, useRef } from 'react'
import { type InsightQuerySpec, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { useUnseen } from '@/hooks/use-unseen'
import { eventMeantBy } from '@/lib/event-names'
import { ensureFilterSchemaAtom, knownEventsAtom } from '../events/filter-schema.atoms'
import { drawnEvents } from '../insights/drawn-events'
import type { resultFor } from '../insights/helpers'
import { eventNames, eventScopes } from './names'

const MINUTE_MS = 60_000
const NONE: readonly string[] = []

// The events that an answer has nothing of only because none was in: no filter keeps them out, and a funnel or a
// retention begins with them.
const plainEvents = (spec: InsightQuerySpec) => {
  if (spec.filterGroups.some(({ filters }) => filters.length > 0)) return []
  const isInSteps = spec.insightType === InsightType.FUNNEL || spec.insightType === InsightType.RETENTION
  const scopes = isInSteps ? spec.events.slice(0, 1).flatMap(({ event }) => event ?? []) : eventScopes(spec)
  return scopes.filter(({ filters }) => filters.length === 0).map(({ kind }) => kind)
}

/**
 * Which events of a board's tile haven't come in. Runs the tile again once one has that its answer lacks, as a stored
 * answer from before does. Without `onMissed`, as anywhere but on a board, there are none.
 */
export const useTileEvents = ({
  answer,
  loading,
  onMissed,
}: {
  answer:
    | (Pick<ReturnType<typeof resultFor>, 'spec' | 'result' | 'coveredRange' | 'goesOn'> & {
        isNew?: boolean
      })
    | undefined
  loading: boolean
  onMissed: (() => void) | undefined
}) => {
  const onBoard = !!onMissed
  const lacking = useMemo(() => {
    if (!onBoard || !answer?.spec) return NONE
    const drawn = drawnEvents(answer.spec, answer.result)
    return eventNames(answer.spec).filter(name => !drawn.includes(name))
  }, [onBoard, answer])

  // A board where every chart has something of all its events never asks for the names.
  const ensureNames = useSetAtom(ensureFilterSchemaAtom)
  const lacksSome = lacking.length > 0
  useEffect(() => {
    if (lacksSome) void ensureNames()
  }, [lacksSome, ensureNames])

  const known = useAtomValue(knownEventsAtom)
  const unseen = useUnseen(lacking)
  const waitedFor = useRef(new Set<string>())
  useEffect(() => {
    for (const name of unseen) waitedFor.current.add(name)
  }, [unseen])

  const ranFor = useRef(new Set<string>())
  // The events that came in after the answer was made.
  const missed = useMemo(() => {
    const end = answer?.coveredRange?.to.getTime()
    if (!known || !answer?.spec || !answer.goesOn || end === undefined) return []
    const plain = plainEvents(answer.spec)
    return known.filter(({ name, lastSeenAt }) => {
      if (!lacking.includes(name)) return false
      // The tile said that it wasn't in, so it has come in since, whenever it happened: a phone can send it late.
      const isAwaited = waitedFor.current.has(name)
      // A run brings a new answer. One that lacks the event again isn't run for it once more, or that could go on
      // forever for one that is dated ahead, by a phone whose clock is wrong.
      if (answer.isNew) return isAwaited && !ranFor.current.has(name)
      return isAwaited || (plain.includes(name) && !!lastSeenAt && timestampMs(lastSeenAt) >= end)
    })
  }, [answer, known, lacking])

  const run = useRef(onMissed)
  run.current = onMissed
  useEffect(() => {
    if (loading || missed.length === 0) return
    const now = Date.now()
    const last = Math.max(...missed.map(({ lastSeenAt }) => (lastSeenAt ? timestampMs(lastSeenAt) : 0)))
    // A board's range ends with the last full minute, so until the next one it would still miss an event of this one.
    const nextMinute = (Math.floor(Math.min(last, now) / MINUTE_MS) + 1) * MINUTE_MS
    const runAgain = () => {
      for (const { name } of missed) ranFor.current.add(name)
      run.current?.()
    }
    const timer = setTimeout(runAgain, Math.max(0, nextMinute - now))
    return () => clearTimeout(timer)
  }, [missed, loading])

  // One that has just come in is missing from the chart until its run is done.
  const comesIn = missed.map(({ name }) => name).filter(name => waitedFor.current.has(name))
  return {
    unseen: lacking.filter(name => unseen.includes(name) || comesIn.includes(name)),
    alike: eventMeantBy(unseen, known),
  }
}
