import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { useEffect, useMemo, useState } from 'react'
import type { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { insightsRPCAtom } from '@/api/rpc'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { arrivalsAtom, type EventSchema, fetchSchemaForKind } from '@/hooks/use-global-filter-schema'
import { propertySource } from './filter-model'
import { picksVisits } from './visit-filters'

export const useSuggestions = (propertyKey: string, filterSource: PropertySource, eventKind?: string) => {
  // A visit began on one of the pages that events have.
  const source = picksVisits({ source: filterSource }) ? propertySource(propertyKey) : filterSource
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const requestKey = propertyKey ? `${source}|${eventKind ?? ''}|${propertyKey}` : ''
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
        const resp = await insightsRPC.getPropertyValues(
          { propertyKey, source, eventKind: eventKind ?? '' },
          { headers },
        )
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

export const useScopedSchema = (kindFilter?: string) => {
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const arrivals = useAtomValue(arrivalsAtom)
  const kind = kindFilter?.trim() ?? ''
  const [result, setResult] = useState<{ key: string; schema: EventSchema | null; error: string | null }>({
    key: '',
    schema: null,
    error: null,
  })
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    if (!kind || !headers) return

    let cancelled = false
    fetchSchemaForKind(kind, insightsRPC, headers, retryCount > 0 ? { force: true } : undefined)
      .then(resp => {
        if (!cancelled) setResult({ key: kind, schema: resp, error: null })
      })
      .catch(err => {
        if (cancelled) return
        console.error(`getFilterSchema("${kind}") failed:`, err)
        setResult({ key: kind, schema: null, error: t`Failed to load filter schema` })
      })
    return () => {
      cancelled = true
    }
  }, [kind, insightsRPC, headers, retryCount, arrivals])

  const isCurrent = result.key === kind
  const schema = kind && isCurrent ? result.schema : null
  const schemaError = kind && isCurrent ? result.error : null
  return { schema, schemaError, retry: () => setRetryCount(c => c + 1) }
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
