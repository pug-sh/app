import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import type { ExplainRequest } from '@/api/genproto/shared/findings/v1/findings_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { findingsRPCAtom } from '@/api/rpc'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { errorReason, rpcErrorMessage } from '@/lib/rpc-error'

// What was asked is wrong or unknown to the server, and stays so however often it is asked.
const FINAL = [Code.InvalidArgument, Code.Unimplemented, Code.NotFound]

// The limits that a span is too large for. The server has others of the same code, which are over in a moment.
const SIZE_LIMITS = ['FINDING_TOO_LARGE', 'QUERY_TOO_SLOW', 'QUERY_TOO_MUCH_MEMORY']

const failed = () => t`Couldn’t compare it with earlier weeks.`

// Whether a server is from before Explain, or from before it counted people, whose proto check refuses them.
const isBehind = (err: ConnectError, { spec }: ExplainRequest) =>
  err.code === Code.Unimplemented ||
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- how the server's message starts
  (err.rawMessage.startsWith('validation error') && spec?.events[0]?.aggregation === AggregationType.UNIQUE_USERS)

// A filter has the server read every event, where it has the counts of a chart without one. The days of a note are the
// server's pick, so nobody can make them fewer.
const tooLarge = (limit: string, { spec, annotationId }: ExplainRequest) => {
  const isFiltered = [...(spec?.filterGroups ?? []), spec?.events[0]?.event].some(each => each?.filters.length)
  if (limit === 'FINDING_TOO_LARGE' && isFiltered) {
    return annotationId
      ? t`Too many events to compare here. Remove the filters to compare every event.`
      : t`Too many events to compare here. Pick a shorter span, or remove the filters to compare every event.`
  }
  return annotationId ? t`Too many events to compare here.` : t`Too many events to compare here. Pick a shorter span.`
}

const refusalOf = (err: unknown, request: ExplainRequest) => {
  const reason = errorReason(err)
  if (reason && SIZE_LIMITS.includes(reason)) return { refused: tooLarge(reason, request), final: true }
  const refused = rpcErrorMessage(err, failed())
  if (!(err instanceof ConnectError) || !FINAL.includes(err.code)) return { refused, final: false }
  return { refused: isBehind(err, request) ? t`This needs a newer Pug server.` : refused, final: true }
}

// Asks what changed in part of a chart. Without an answer yet there is none, and a refusal is one, final where asking again
// would change nothing.
export const useExplain = (request: ExplainRequest) => {
  const rpc = useAtomValue(findingsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const key = stringifyQueryKey({ headers, request })
  const { data, dataKey, loading, retry } = useDebouncedQuery(
    key,
    async signal => {
      try {
        const { finding } = await rpc.explain(request, { headers, signal })
        return finding ? { finding } : { refused: failed(), final: false }
      } catch (err) {
        return refusalOf(err, request)
      }
    },
    { enabled: headers !== undefined, debounceMs: 0 },
  )
  return { answer: loading || dataKey !== key ? undefined : data, retry }
}
