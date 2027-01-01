import { t } from '@lingui/core/macro'
import { atom, useAtomValue } from 'jotai'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import type { EventNameMeta, GetFilterSchemaResponse, PropertyKeyMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { insightsRPCAtom } from '@/api/rpc'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { isUnseen } from '@/lib/event-names'
import { nameComma } from '@/lib/intl'
import { isSavedKind, kindsOf } from '@/lib/saved-events'
import { useSavedEvents } from './use-saved-events'

/** What the events of a kind have. Of one that hasn't come in yet, `unseen`, it is what Pug knows beforehand. */
export type EventSchema = GetFilterSchemaResponse & { unseen?: boolean }

// Goes up as an event comes in whose properties were read before that. Whoever shows properties reads them again then.
export const arrivalsAtom = atom(0)

const CACHE_TTL = 300_000 // 5 minutes
const UNSEEN_TTL = 55_000 // Less than the minute after which such an event is asked for again.
const FAILURE_TTL = 30_000 // 30 seconds
const schemaCache = new Map<string, { data: EventSchema; ts: number }>()
const failureCache = new Map<string, number>()
const inFlight = new Map<string, Promise<EventSchema>>()
// The events whose properties were read before they came in.
const readTooEarly = new Set<string>()
// The project the cache was last read for: a switch empties it, so the next project's schemas are fresh.
let cachedProjectId: string | undefined

export const clearSchemaCache = () => {
  schemaCache.clear()
  inFlight.clear()
  failureCache.clear()
  readTooEarly.clear()
}

const cacheKey = (kind: string, headers: Record<string, string> | undefined) =>
  `${headers?.['x-project-id'] ?? ''}\0${kind}`

/**
 * Takes the events that a read of the project's names brought, whichever read it was. What was read of one before it
 * came in is out of date, so everyone who shows its properties reads them again.
 */
export const noteNamesAtom = atom(null, (get, set, events: readonly EventNameMeta[]) => {
  const headers = get(projectHeaderAtom)
  const arrived = events.map(({ name }) => cacheKey(name, headers)).filter(key => readTooEarly.has(key))
  if (arrived.length === 0) return
  for (const key of arrived) {
    readTooEarly.delete(key)
    // The read that brought the event can have brought its properties too.
    if (schemaCache.get(key)?.data.unseen) schemaCache.delete(key)
  }
  set(arrivalsAtom, count => count + 1)
})

const withStandard = async (kind: string, schema: GetFilterSchemaResponse): Promise<EventSchema> => {
  // The names and the properties are two reads, and the event can come in between them.
  if (!isUnseen(schema.events, kind) || schema.customPropertyKeys.length > 0) return schema
  // On demand: it brings the fields of all the standard events along.
  const { standardProperties } = await import('@/lib/well-known-events')
  return { ...schema, unseen: true, customPropertyKeys: standardProperties(kind) }
}

export const fetchSchemaForKind = (
  kind: string,
  rpc: {
    getFilterSchema: (
      req: { eventKind: string },
      options?: { headers?: HeadersInit },
    ) => Promise<GetFilterSchemaResponse>
  },
  headers: Record<string, string> | undefined,
  opts?: { force?: boolean },
) => {
  const key = cacheKey(kind, headers)
  const cached = schemaCache.get(key)
  if (cached) {
    if (Date.now() - cached.ts > (isUnseen(cached.data.events, kind) ? UNSEEN_TTL : CACHE_TTL)) {
      schemaCache.delete(key)
    } else {
      return Promise.resolve(cached.data)
    }
  }

  if (!opts?.force) {
    const failedAt = failureCache.get(key)
    if (failedAt && Date.now() - failedAt < FAILURE_TTL) {
      // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
      return Promise.reject(new Error('Schema fetch recently failed, retry in a few seconds'))
    }
  } else {
    failureCache.delete(key)
  }

  const running = inFlight.get(key)
  if (running) return running

  const request = (async () => {
    try {
      const schema = await withStandard(kind, await rpc.getFilterSchema({ eventKind: kind }, { headers }))
      schemaCache.set(key, { data: schema, ts: Date.now() })
      if (schema.unseen) readTooEarly.add(key)
      failureCache.delete(key)
      return schema
    } catch (err) {
      failureCache.set(key, Date.now())
      throw err
    } finally {
      inFlight.delete(key)
    }
  })()
  inFlight.set(key, request)
  return request
}

const intersectByName = <T extends { name: string }>(lists: T[][]): T[] => {
  if (lists.length === 0) return []
  if (lists.length === 1) return lists[0]

  const presentInAll = new Set(lists[0].map(x => x.name))
  for (let i = 1; i < lists.length; i++) {
    const current = new Set(lists[i].map(x => x.name))
    for (const name of presentInAll) {
      if (!current.has(name)) presentInAll.delete(name)
    }
  }

  return lists[0].filter(x => presentInAll.has(x.name))
}

// Counted together, and in the server's order: what most events have comes first.
const uniteByName = (lists: PropertyKeyMeta[][]) => {
  const united = new Map<string, PropertyKeyMeta>()
  for (const key of lists.flat()) {
    const other = united.get(key.name)
    united.set(key.name, other ? { ...other, count: other.count + key.count } : key)
  }
  return [...united.values()].sort((a, b) => Number(b.count - a.count))
}

/** The schemas that say what several events have in common: not those of unseen events, unless there are no others. */
export const withoutUnseen = (schemas: EventSchema[]) => {
  const known = schemas.filter(({ unseen }) => !unseen)
  return known.length > 0 ? known : schemas
}

const NO_KINDS: EventSchema[] = []

/** What several events have in common. What is known of people is the project's own. */
export const buildCommonSchema = (
  baseSchema: GetFilterSchemaResponse | null,
  scoped: EventSchema[],
): EventSchema | null => {
  const schemas = withoutUnseen(scoped)
  if (schemas.length === 0) return baseSchema
  const first = schemas[0]
  return {
    ...first,
    autoPropertyKeys: intersectByName(schemas.map(s => s.autoPropertyKeys)),
    customPropertyKeys: intersectByName(schemas.map(s => s.customPropertyKeys)),
    profilePropertyKeys: baseSchema?.profilePropertyKeys ?? first.profilePropertyKeys,
  }
}

const buildAnySchema = (baseSchema: GetFilterSchemaResponse | null, scoped: EventSchema[]): EventSchema | null => {
  const common = buildCommonSchema(baseSchema, scoped)
  const schemas = withoutUnseen(scoped)
  if (!common || schemas.length < 2) return common
  return {
    ...common,
    autoPropertyKeys: uniteByName(schemas.map(s => s.autoPropertyKeys)),
    customPropertyKeys: uniteByName(schemas.map(s => s.customPropertyKeys)),
  }
}

export const useGlobalFilterSchema = ({
  baseSchema,
  baseSchemaError,
  selectedEventKinds,
}: {
  baseSchema: GetFilterSchemaResponse | null
  baseSchemaError: string | null
  selectedEventKinds: string[]
}) => {
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const arrivals = useAtomValue(arrivalsAtom)

  const projectId = headers?.['x-project-id'] ?? ''

  useEffect(() => {
    if (cachedProjectId !== undefined && cachedProjectId !== projectId) clearSchemaCache()
    cachedProjectId = projectId
  }, [projectId])

  const [result, setResult] = useState<{
    key: string
    schemas: ReadonlyMap<string, EventSchema> | null
    error: string | null
  }>({
    key: '',
    schemas: null,
    error: null,
  })

  // A saved event stands for its own, which are none until they are known.
  const saved = useSavedEvents(selectedEventKinds.some(kind => isSavedKind(kind)))
  const { kindsKey, isComplete } = useMemo(() => {
    const lists = selectedEventKinds.map(kind => kindsOf(kind.trim(), saved.events))
    const sorted = [...new Set(lists.flatMap(kinds => kinds ?? []).filter(Boolean))].sort()
    return { kindsKey: JSON.stringify(sorted), isComplete: !lists.includes(null) }
  }, [selectedEventKinds, saved.events])

  useEffect(() => {
    if (!headers) return
    const kinds = JSON.parse(kindsKey) as string[]
    if (kinds.length === 0) return

    let cancelled = false
    const loadSchemas = async () => {
      const results = await Promise.allSettled(kinds.map(kind => fetchSchemaForKind(kind, insightsRPC, headers)))
      if (cancelled) return
      const schemas = new Map<string, EventSchema>()
      const failures: string[] = []
      for (const [i, r] of results.entries()) {
        if (r.status === 'fulfilled') schemas.set(kinds[i], r.value)
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- only the console shows it
        else failures.push(r.reason instanceof Error ? r.reason.message : 'Unknown error')
      }
      const failedKinds = kinds.filter((_, i) => results[i].status === 'rejected')
      if (failedKinds.length > 0) console.warn('Filter schemas failed for:', failedKinds, failures)
      const failed = failedKinds.join(nameComma())
      let error: string | null = null
      if (schemas.size === 0) {
        error = t`Failed to load filter schema for ${failed}`
      } else if (failedKinds.length > 0) {
        error = t`Filter schemas failed for: ${failed}. Filter properties may be incomplete.`
      }
      // Once, however many ask for the same.
      if (error && schemas.size > 0) toast.warning(error, { id: error })
      setResult({
        key: kindsKey,
        schemas: schemas.size > 0 ? schemas : null,
        error,
      })
    }
    void loadSchemas()
    return () => {
      cancelled = true
    }
  }, [kindsKey, insightsRPC, headers, arrivals])

  const hasKinds = kindsKey !== '[]'
  const isCurrent = result.key === kindsKey
  const byKind = hasKinds && isCurrent ? result.schemas : null
  const scopedSchemas = useMemo(() => byKind && [...byKind.values()], [byKind])
  const scopedError = hasKinds && isCurrent ? result.error : null
  const schema = useMemo<EventSchema | null>(
    () => (scopedSchemas ? buildCommonSchema(baseSchema, scopedSchemas) : baseSchema),
    [baseSchema, scopedSchemas],
  )
  // With what any of the kinds was sent with, for a control that says itself which of them has it.
  const anySchema = useMemo<EventSchema | null>(
    () => (scopedSchemas ? buildAnySchema(baseSchema, scopedSchemas) : baseSchema),
    [baseSchema, scopedSchemas],
  )
  // What one kind was sent with, undefined until that is there. It stays while another kind's loads. Of a saved event it
  // is what any of its own was sent with.
  const schemaOf = (kind: string) => {
    if (!isSavedKind(kind)) return result.schemas?.get(kind)
    const own = kindsOf(kind, saved.events)?.map(each => result.schemas?.get(each)) ?? []
    const sent = own.filter(each => each !== undefined)
    if (sent.length === 0 || sent.length < own.length) return undefined
    return buildAnySchema(baseSchema, sent) ?? undefined
  }

  const schemaError = scopedError ?? baseSchemaError
  // The properties of each kind by itself, for who has to know that all of them have one. A list of some would say that
  // the missing kind has them too, so it is null until all are there, and stays so where one failed.
  let kindSchemas = scopedError || !isComplete ? null : scopedSchemas
  if (!hasKinds && isComplete) kindSchemas = NO_KINDS
  const kindError = scopedError ?? (!isComplete && saved.failed ? t`Failed to load filter schema` : null)
  return { schema, anySchema, schemaOf, schemaError, kindSchemas, kindError }
}
