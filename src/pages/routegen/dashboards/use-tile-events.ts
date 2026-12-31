import { timestampMs } from '@bufbuild/protobuf/wkt'
import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useMemo, useRef } from 'react'
import { useStable, useUnseen } from '@/hooks/use-unseen'
import { eventMeantBy, isUnseen } from '@/lib/event-names'
import { ensureFilterSchemaAtom, knownEventsAtom } from '../events/filter-schema.atoms'
import { drawnEvents, usualEvents } from '../insights/drawn-events'
import type { resultFor } from '../insights/helpers'
import { isMissed } from './missed-events'
import { eventNames } from './names'

const MINUTE_MS = 60_000
const NONE: readonly string[] = []

/**
 * Which events of a board's tile haven't come in. Runs the tile again once one has that its answer lacks, as a stored
 * answer from before does. Without `onMissed`, as anywhere but on a board, there are none.
 */
export const useTileEvents = ({
  answer,
  compared,
  loading,
  onMissed,
}: {
  answer:
    | (Pick<ReturnType<typeof resultFor>, 'spec' | 'result' | 'coveredRange' | 'goesOn'> & {
        isNew?: boolean
      })
    | undefined
  // The answer for the period that the tile is compared with. An event that only this one has is in.
  compared: Pick<ReturnType<typeof resultFor>, 'spec' | 'result'> | undefined
  loading: boolean
  onMissed: (() => void) | undefined
}) => {
  const onBoard = !!onMissed
  // Those that were in before, by the period that the tile is compared with or by its usual range. Its own answer can
  // still lack them, and then has to be made again once they come in again.
  const before = useMemo(() => {
    if (!onBoard) return NONE
    const compares = compared ? drawnEvents(compared.spec, compared.result) : NONE
    return answer ? [...compares, ...usualEvents(answer.spec, answer.result)] : compares
  }, [onBoard, compared, answer])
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
  const unseen = useUnseen(lacking, { before })
  const awaited = useRef(new Set<string>())
  // Those from before that the list of names lacked, so what it says of one later is news to the tile.
  const wasIn = useRef(new Set<string>())
  useEffect(() => {
    for (const name of unseen) awaited.current.add(name)
    for (const name of before) {
      // The tile can have said that it isn't in, until the answer that has it was there.
      awaited.current.delete(name)
      if (isUnseen(known, name)) wasIn.current.add(name)
    }
  }, [unseen, before, known])

  const ranFor = useRef(new Set<string>())
  const missed = useMemo(() => {
    if (!known || !answer) return []
    const told = { awaited: awaited.current, wasIn: wasIn.current, ranFor: ranFor.current }
    return known.filter(event => lacking.includes(event.name) && isMissed(event, answer, told))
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
  const comesIn = missed.map(({ name }) => name).filter(name => awaited.current.has(name))
  return {
    unseen: useStable(lacking.filter(name => unseen.includes(name) || comesIn.includes(name))),
    alike: eventMeantBy(unseen, known),
  }
}
