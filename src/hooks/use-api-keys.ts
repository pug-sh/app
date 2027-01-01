import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { useCallback, useEffect, useRef, useState } from 'react'
import { type ApiKey, ApiKeyKind } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { projectsRPCAtom } from '@/api/rpc'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'

const NO_KEYS: ApiKey[] = []

// Stands in for the project's public key in a snippet when there is none to show. Once the key
// state resolves, that is a fact (every public key was revoked) and the placeholder is honest,
// where an empty string would silently ship a broken init. While the key is still unresolved it is
// not a fact, so a snippet with it withholds Copy instead.
export const PUBLIC_KEY_PLACEHOLDER = 'YOUR_PUBLIC_KEY'

// Any public key authenticates the project, so take the first one: the backend resolves a
// project by the key's own token, with no notion of a primary. It can be absent: every public
// key is revocable, including the starter one created with the project.
export const publicKeyOf = (keys: ApiKey[]) => keys.find(k => k.kind === ApiKeyKind.PUBLIC)?.key ?? ''

type Result = { keys: ApiKey[]; error: string | null }
export type ApiKeyList = ReturnType<typeof useApiKeys>

// The active project's API keys. Both the settings page and the overview setup screen list them,
// so the fetch lives here rather than being duplicated per page. Held in local state rather than
// the shared workspace atoms: nothing outside those two views needs them, and ListApiKeys returns
// no secret: a public key comes back in full, a private key only as its mask.
//
// Nothing here tracks which project a result was for: the router remounts the page on a project
// switch (see ProjectSync), so a fresh mount starts from `result: null`.
export const useApiKeys = () => {
  const projectsRPC = useAtomValue(projectsRPCAtom)
  const projectHeaders = useAtomValue(projectHeaderAtom)

  const [result, setResult] = useState<Result | null>(null)
  const [fetching, setFetching] = useState(false)

  // reload is handed to the callers and fired from create, revoke, and their Retry buttons on top
  // of the mount effect, so two requests are easily in flight at once. Last-writer-wins would let a
  // superseded one land, and the overview interpolates the public key into a copy-paste SDK
  // snippet, so a stale winner is a snippet built from the wrong key.
  const latestRequestRef = useRef(0)

  const reload = useCallback(async () => {
    if (!projectHeaders) return
    const requestId = ++latestRequestRef.current
    setFetching(true)
    try {
      const resp = await projectsRPC.listApiKeys({}, { headers: projectHeaders })
      if (requestId !== latestRequestRef.current) return
      setResult({ keys: resp.apiKeys, error: null })
    } catch (err) {
      if (requestId !== latestRequestRef.current) return
      const fallback = t`Failed to load API keys`
      setResult({ keys: [], error: rpcErrorMessage(err, fallback) })
      toastRPCError(err, fallback)
    } finally {
      if (requestId === latestRequestRef.current) setFetching(false)
    }
  }, [projectsRPC, projectHeaders])

  useEffect(() => {
    reload()
  }, [reload])

  // `loading` is "no list yet", not "a request is in flight": reload() is also fired after create
  // and revoke, and ORing the two would blank the caller's whole table on every
  // mutation. `refreshing` carries the in-flight half for callers that want it.
  return {
    keys: result?.keys ?? NO_KEYS,
    loading: !result,
    refreshing: fetching,
    error: result?.error ?? null,
    reload,
  }
}
