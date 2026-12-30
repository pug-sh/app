import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { insightsRPCAtom } from '@/api/rpc'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { nameComma } from '@/lib/intl'

const CACHE_TTL = 300_000 // 5 minutes
const FAILURE_TTL = 30_000 // 30 seconds
const schemaCache = new Map<string, { data: GetFilterSchemaResponse; ts: number }>()
const failureCache = new Map<string, number>()
const inFlight = new Map<string, Promise<GetFilterSchemaResponse>>()
// The project the cache was last read for: a switch empties it, so the next project's schemas are fresh.
let cachedProjectId: string | undefined

export const clearSchemaCache = () => {
  schemaCache.clear()
  inFlight.clear()
  failureCache.clear()
}

const cacheKey = (kind: string, headers: Record<string, string> | undefined) =>
  `${headers?.['x-project-id'] ?? ''}\0${kind}`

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
    if (Date.now() - cached.ts > CACHE_TTL) {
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
      const resp = await rpc.getFilterSchema({ eventKind: kind }, { headers })
      schemaCache.set(key, { data: resp, ts: Date.now() })
      failureCache.delete(key)
      return resp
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

const NO_KINDS: GetFilterSchemaResponse[] = []

const buildCommonSchema = (
  baseSchema: GetFilterSchemaResponse | null,
  scoped: GetFilterSchemaResponse[],
): GetFilterSchemaResponse | null => {
  if (scoped.length === 0) return baseSchema
  const first = scoped[0]
  return {
    ...first,
    autoPropertyKeys: intersectByName(scoped.map(s => s.autoPropertyKeys)),
    customPropertyKeys: intersectByName(scoped.map(s => s.customPropertyKeys)),
    profilePropertyKeys: baseSchema?.profilePropertyKeys ?? first.profilePropertyKeys,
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

  const projectId = headers?.['x-project-id'] ?? ''

  useEffect(() => {
    if (cachedProjectId !== undefined && cachedProjectId !== projectId) clearSchemaCache()
    cachedProjectId = projectId
  }, [projectId])

  const [result, setResult] = useState<{
    key: string
    schemas: GetFilterSchemaResponse[] | null
    error: string | null
  }>({
    key: '',
    schemas: null,
    error: null,
  })

  const kindsKey = useMemo(() => {
    const sorted = [...new Set(selectedEventKinds.map(k => k.trim()).filter(Boolean))].sort()
    return JSON.stringify(sorted)
  }, [selectedEventKinds])

  useEffect(() => {
    if (!headers) return
    const kinds = JSON.parse(kindsKey) as string[]
    if (kinds.length === 0) return

    let cancelled = false
    const loadSchemas = async () => {
      const results = await Promise.allSettled(kinds.map(kind => fetchSchemaForKind(kind, insightsRPC, headers)))
      if (cancelled) return
      const schemas: GetFilterSchemaResponse[] = []
      const failures: string[] = []
      for (const r of results) {
        if (r.status === 'fulfilled') schemas.push(r.value)
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- only the console shows it
        else failures.push(r.reason instanceof Error ? r.reason.message : 'Unknown error')
      }
      const failedKinds = kinds.filter((_, i) => results[i].status === 'rejected')
      if (failedKinds.length > 0) console.warn('Filter schemas failed for:', failedKinds, failures)
      const failed = failedKinds.join(nameComma())
      let error: string | null = null
      if (schemas.length === 0) {
        error = t`Failed to load filter schema for ${failed}`
      } else if (failedKinds.length > 0) {
        error = t`Filter schemas failed for: ${failed}. Filter properties may be incomplete.`
      }
      if (error && schemas.length > 0) toast.warning(error)
      setResult({
        key: kindsKey,
        schemas: schemas.length > 0 ? schemas : null,
        error,
      })
    }
    void loadSchemas()
    return () => {
      cancelled = true
    }
  }, [kindsKey, insightsRPC, headers])

  const hasKinds = kindsKey !== '[]'
  const isCurrent = result.key === kindsKey
  const scopedSchemas = hasKinds && isCurrent ? result.schemas : null
  const scopedError = hasKinds && isCurrent ? result.error : null
  const schema = useMemo(
    () => (scopedSchemas ? buildCommonSchema(baseSchema, scopedSchemas) : baseSchema),
    [baseSchema, scopedSchemas],
  )

  const schemaError = scopedError ?? baseSchemaError
  // The properties of each kind by itself, for who has to know that all of them have one. A list of some would say that
  // the missing kind has them too, so it is null until all are there, and stays so where one failed.
  let kindSchemas = scopedError ? null : scopedSchemas
  if (!hasKinds) kindSchemas = NO_KINDS
  return { schema, schemaError, kindSchemas, kindError: scopedError }
}
