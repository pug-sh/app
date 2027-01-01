import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Plus } from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import { type Endpoint, EndpointState, type ListResponse } from '@/api/genproto/dashboard/endpoints/v1/endpoints_pb'
import { endpointsRPCAtom } from '@/api/rpc'
import { useCan } from '@/auth/can'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { useNow } from '@/hooks/use-relative-time'
import { rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { USUAL_DOMAIN } from '../server-url'
import { AddressForm } from './address-form'
import { EndpointRow } from './endpoint-row'

type Answer = Pick<ListResponse, 'endpoints' | 'unlistedProxy' | 'regularChecks'>

const hasCode = (err: unknown, code: Code) => err instanceof ConnectError && err.code === code

// Its room is that of the form, which most projects see.
const FormSkeleton = () => (
  <>
    <Skeleton className="h-8 w-full max-w-xs" />
    <Skeleton className="mt-2.5 h-3 w-64" />
  </>
)

// Events that come through a proxy which isn't here. It doesn't say where that runs: anybody could make an address up,
// and the owner might then put a stranger's on their site.
const UnlistedProxy = ({ mayAdd }: { mayAdd: boolean }) => (
  <div className="mb-4 flex gap-2.5 text-sm">
    <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning" />
    <p>
      {mayAdd ? (
        <Trans>
          Events reach this project through a proxy that isn't entered here. Until it is, all of those visitors seem to
          be where the proxy is, and Pug may count many of them as one person or as bots. Enter its address below.
        </Trans>
      ) : (
        <Trans>
          Events reach this project through a proxy that isn't entered here. Until it is, all of those visitors seem to
          be where the proxy is, and Pug may count many of them as one person or as bots. Ask an admin to enter its
          address.
        </Trans>
      )}
    </p>
  </div>
)

// The proxies on the customer's own site that this project's events come through. `publicKey` goes into the site's code.
const OwnDomain = ({ publicKey }: { publicKey?: string }) => {
  const endpointsRPC = useAtomValue(endpointsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const can = useCan()
  const mayAdd = can('create', 'endpoint')
  const mayCheck = can('update', 'endpoint')
  const now = useNow()

  const [answer, setAnswer] = useState<Answer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [unsupported, setUnsupported] = useState(false)
  const [adding, setAdding] = useState(false)
  const [checking, setChecking] = useState<string[]>([])
  const [asking, setAsking] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string[]>([])
  // Only the newest list counts, and none that was asked for before an address was added or removed here.
  const newest = useRef(0)
  // What checks have found since that list was asked for. It may still say what was so before them.
  const checked = useRef(new Map<string, Endpoint>())
  const running = useRef(new Map<string, ReturnType<typeof endpointsRPC.check>>())

  const load = useCallback(async () => {
    if (!headers) return
    const request = ++newest.current
    checked.current.clear()
    setError(null)
    try {
      const listed = await endpointsRPC.list({}, { headers })
      if (request !== newest.current) return
      setAnswer({ ...listed, endpoints: listed.endpoints.map(e => checked.current.get(e.id) ?? e) })
    } catch (err) {
      if (request !== newest.current) return
      // A server from before proxies.
      if (hasCode(err, Code.Unimplemented)) setUnsupported(true)
      else setError(rpcErrorMessage(err, t`Failed to load the addresses`))
    }
  }, [endpointsRPC, headers])

  useEffect(() => {
    load()
  }, [load])

  const change = (edit: (endpoints: Endpoint[]) => Endpoint[], unlistedProxy?: boolean) => {
    newest.current++
    setAnswer(
      old => old && { ...old, endpoints: edit(old.endpoints), unlistedProxy: unlistedProxy ?? old.unlistedProxy },
    )
  }
  const replace = (found: Endpoint) => {
    checked.current.set(found.id, found)
    setAnswer(old => old && { ...old, endpoints: old.endpoints.map(e => (e.id === found.id ? found : e)) })
  }

  // One at a time for each: until the first is through, the server answers a second one with what it knew before.
  const askForCheck = (id: string) => {
    if (!headers) return
    const asked =
      running.current.get(id) ??
      endpointsRPC.check({ id }, { headers }).finally(() => {
        running.current.delete(id)
      })
    running.current.set(id, asked)
    return asked
  }

  const check = async (id: string) => {
    setChecking(ids => [...ids, id])
    try {
      const found = await askForCheck(id)
      if (found?.endpoint) replace(found.endpoint)
    } catch (err) {
      toastRPCError(err, t`Failed to check the address`)
      // Somebody else has removed it.
      if (hasCode(err, Code.NotFound)) await load()
    } finally {
      setChecking(ids => ids.filter(other => other !== id))
    }
  }

  // Whoever comes back from Cloudflare may have it running by now. A problem doesn't show by itself, though: somebody who
  // is only back to copy the route hasn't failed at anything yet.
  const lookAgain = useEffectEvent(() => {
    if (!mayCheck) return
    for (const { id, state } of answer?.endpoints ?? []) {
      if (state === EndpointState.WORKING) continue
      askForCheck(id)?.then(
        ({ endpoint }) => {
          if (endpoint && endpoint.state !== state) replace(endpoint)
        },
        // The button says why.
        () => {},
      )
    }
  })

  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) lookAgain()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const add = async (address: string) => {
    if (!headers) return
    const { endpoint } = await endpointsRPC.create({ address }, { headers })
    trackFeature({ featureId: 'own_domain.add', featureName: 'Add an own domain' })
    setAdding(false)
    if (!endpoint) return load()
    // A list that was asked for meanwhile may have it already.
    change(endpoints => (endpoints.some(e => e.id === endpoint.id) ? endpoints : [...endpoints, endpoint]), false)
    // It runs already, so there is nothing to wait for but Pug's own look at it.
    if (answer?.unlistedProxy) check(endpoint.id)
  }

  const remove = async (id: string) => {
    if (!headers) return
    setRemoving(ids => [...ids, id])
    try {
      await endpointsRPC.delete({ id }, { headers })
      trackFeature({ featureId: 'own_domain.remove', featureName: 'Remove an own domain' })
      change(endpoints => endpoints.filter(e => e.id !== id))
    } catch (err) {
      toastRPCError(err, t`Failed to remove the address`)
    }
    setAsking(null)
    // Whether events still come through it, or that somebody else had removed it.
    await load()
    setRemoving(ids => ids.filter(other => other !== id))
  }

  const endpoints = answer?.endpoints ?? []
  // Without the right to add one there is nothing here to see before there is one.
  if (unsupported || (!mayAdd && !endpoints.length && !answer?.unlistedProxy)) return null

  const usualHost = <span translate="no">{USUAL_DOMAIN}</span>
  const hasForm = adding || !endpoints.length
  return (
    <section>
      <SectionHeader
        title={t`Your own domain`}
        description={
          <Trans>
            Load Pug and send events through your own domain instead of {usualHost}. Ad blockers are less likely to stop
            them.
          </Trans>
        }
      />
      {!answer && !error && <FormSkeleton />}
      {error && <LoadError message={error} retry={load} className={answer ? 'mb-4' : undefined} />}
      {answer?.unlistedProxy && <UnlistedProxy mayAdd={mayAdd} />}
      {endpoints.map(endpoint => (
        <EndpointRow
          key={endpoint.id}
          endpoint={endpoint}
          isLast={endpoints.length === 1}
          regularChecks={!!answer?.regularChecks}
          publicKey={publicKey}
          now={now}
          checking={checking.includes(endpoint.id)}
          asking={asking === endpoint.id}
          removing={removing.includes(endpoint.id)}
          onCheck={() => check(endpoint.id)}
          onAskRemove={() => setAsking(endpoint.id)}
          onRemove={() => remove(endpoint.id)}
          onKeep={() => setAsking(null)}
        />
      ))}
      {answer && mayAdd && (
        <div className={endpoints.length ? 'mt-4' : undefined}>
          {hasForm ? (
            <AddressForm
              isRunning={answer.unlistedProxy}
              onAdd={add}
              onCancel={adding ? () => setAdding(false) : undefined}
            />
          ) : (
            <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
              <Plus />
              <Trans>Add another</Trans>
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

export default OwnDomain
