import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { useEffect, useMemo, useState } from 'react'
import { GetFilterSchemaResponseSchema, type PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { insightsRPCAtom } from '@/api/rpc'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { arrivalsAtom, buildCommonSchema, type EventSchema, fetchSchemaForKind } from '@/hooks/use-global-filter-schema'
import { useSavedEvents } from '@/hooks/use-saved-events'
import { isSavedKind, kindsOf } from '@/lib/saved-events'
import { propertySource } from './filter-model'
import { picksVisits } from './visit-filters'

export const useSuggestions = (propertyKey: string, filterSource: PropertySource, kindFilter = '') => {
  // A visit began on one of the pages that events have.
  const source = picksVisits({ source: filterSource }) ? propertySource(propertyKey) : filterSource
  const saved = useSavedEvents(isSavedKind(kindFilter)).events
  const kinds = kindsOf(kindFilter, saved)
  // The server has them for one event, or for all together, which is the nearest to a saved one of several.
  const eventKind = kinds?.length === 1 ? kinds[0] : ''
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const requestKey = propertyKey ? `${source}|${eventKind}|${propertyKey}` : ''
  const [result, setResult] = useState<{ key: string; suggestions: string[]; error: boolean }>({
    key: '',
    suggestions: [],
    error: false,
  })

  useEffect(() => {
    if (!propertyKey) return

    let cancelled = false
    const loadSuggestions = async () => {
      try {
        const resp = await insightsRPC.getPropertyValues({ propertyKey, source, eventKind }, { headers })
        if (!cancelled) {
          setResult({ key: requestKey, suggestions: resp.values, error: false })
        }
      } catch (err) {
        if (!cancelled) {
          console.error('getPropertyValues failed:', err)
          setResult({ key: requestKey, suggestions: [], error: true })
        }
      }
    }
    void loadSuggestions()
    return () => {
      cancelled = true
    }
  }, [propertyKey, source, eventKind, insightsRPC, headers, requestKey])

  const loaded = !requestKey || result.key === requestKey
  const error = loaded ? result.error : false
  const suggestions = loaded ? result.suggestions : []
  return { suggestions, loaded, error }
}

const NO_PROPERTIES: EventSchema = create(GetFilterSchemaResponseSchema)

/** What an event has. A saved one has what all of its events do, and nothing once it was deleted. */
export const useScopedSchema = (kindFilter?: string) => {
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const arrivals = useAtomValue(arrivalsAtom)
  const kind = kindFilter?.trim() ?? ''
  const saved = useSavedEvents(isSavedKind(kind))
  const key = JSON.stringify(kind ? kindsOf(kind, saved.events) : [])
  const [result, setResult] = useState<{ key: string; schema: EventSchema | null; error: string | null }>({
    key: '',
    schema: null,
    error: null,
  })
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const kinds = JSON.parse(key) as string[] | null
    if (!kinds?.length || !headers) return

    let cancelled = false
    const opts = retryCount > 0 ? { force: true } : undefined
    Promise.all(kinds.map(each => fetchSchemaForKind(each, insightsRPC, headers, opts)))
      .then(schemas => {
        if (!cancelled) setResult({ key, schema: buildCommonSchema(null, schemas), error: null })
      })
      .catch(err => {
        if (cancelled) return
        console.error(`getFilterSchema(${key}) failed:`, err)
        setResult({ key, schema: null, error: t`Failed to load filter schema` })
      })
    return () => {
      cancelled = true
    }
  }, [key, insightsRPC, headers, retryCount, arrivals])

  const retry = () => {
    if (saved.failed) void saved.retry()
    setRetryCount(c => c + 1)
  }
  if (!kind) return { schema: null, schemaError: null, retry }
  if (key === '[]') return { schema: NO_PROPERTIES, schemaError: null, retry }
  if (key === 'null') return { schema: null, schemaError: saved.failed ? t`Failed to load filter schema` : null, retry }
  const isCurrent = result.key === key
  return { schema: isCurrent ? result.schema : null, schemaError: isCurrent ? result.error : null, retry }
}

// The properties that events of a kind have had, or undefined where that isn't known: not yet, or the list failed.
export const useSentProperties = (kind = '') => {
  const { schema, schemaError } = useScopedSchema(kind)
  const properties = useMemo(() => {
    if (!schema) return undefined
    // The server lists pug's own for every kind, with a count of 0 where no event has them.
    const listed = [...schema.autoPropertyKeys, ...schema.customPropertyKeys]
    return listed.filter(({ count }) => count > 0n).map(({ name }) => name)
  }, [schema])
  return { properties, loading: !!kind && !schema && !schemaError }
}
