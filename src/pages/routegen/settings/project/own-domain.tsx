import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Plus } from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import {
  type Endpoint,
  EndpointKind,
  EndpointState,
  type ListResponse,
} from '@/api/genproto/dashboard/endpoints/v1/endpoints_pb'
import { endpointsRPCAtom } from '@/api/rpc'
import { useCan } from '@/auth/can'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { loadBillingAtom } from '@/data/billing.atoms'
import { storedPrefsAtom } from '@/data/stored-prefs'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { useNow } from '@/hooks/use-relative-time'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { USUAL_DOMAIN } from '../server-url'
import { AddressForm, AddressFormSkeleton } from './address-form'
import { isName } from './endpoint-kind'
import { EndpointRow } from './endpoint-row'

type Answer = Pick<ListResponse, 'endpoints' | 'unlistedProxy' | 'regularChecks' | 'namesEnabled' | 'namesNeedPlan'>

// Pug asks Cloudflare about a name, and may ask it only so often for all customers together.
const LOOK_AGAIN_MS = 15_000

// A name that goes on by itself once its DNS record is right.
const isPending = (endpoint: Endpoint) =>
  isName(endpoint) && [EndpointState.WAITING, EndpointState.SECURING].includes(endpoint.state)

const hasCode = (err: unknown, code: Code) => err instanceof ConnectError && err.code === code

// Whether the server ran names when this browser last asked, and whether they took a plan. Until it answers, this says how
// much room the form takes.
const lastSeenAtom = storedPrefsAtom('pug:ownDomain', stored => {
  const { hasNames, needsPlan } = (stored ?? {}) as { hasNames?: unknown; needsPlan?: unknown }
  return { hasNames: hasNames === true, needsPlan: needsPlan === true }
})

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

// Where this project's events come in on the customer's own domain: proxies on their site, and names whose DNS record
// leads to Pug. `publicKey` goes into the site's code.
const OwnDomain = ({ publicKey }: { publicKey?: string }) => {
  const endpointsRPC = useAtomValue(endpointsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const can = useCan()
  const mayAdd = can('create', 'endpoint')
  const mayCheck = can('update', 'endpoint')
  const now = useNow()
  const [lastSeen, setLastSeen] = useAtom(lastSeenAtom)
  const reloadBilling = useSetAtom(loadBillingAtom)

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
      setLastSeen({ hasNames: listed.namesEnabled, needsPlan: listed.namesNeedPlan })
    } catch (err) {
      if (request !== newest.current) return
      // A server from before proxies.
      if (hasCode(err, Code.Unimplemented)) setUnsupported(true)
      else setError(rpcErrorMessage(err, t`Failed to load the addresses`))
    }
  }, [endpointsRPC, headers, setLastSeen])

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

  // A check that nobody asked for. Nothing is said when it fails: the next one or the button will tell.
  const look = ({ id, state }: Endpoint) => {
    askForCheck(id)?.then(
      ({ endpoint }) => {
        // What is wrong with a proxy doesn't show by itself, since somebody who is only back to copy the route hasn't
        // failed at anything yet. A DNS record is there or it isn't.
        if (endpoint && (isName(endpoint) || endpoint.state !== state)) replace(endpoint)
      },
      err => {
        // Somebody else has removed it.
        if (hasCode(err, Code.NotFound)) load()
      },
    )
  }
  const lookAgain = useEffectEvent((isDue: (endpoint: Endpoint) => boolean) => {
    if (mayCheck && !document.hidden) answer?.endpoints.filter(isDue).forEach(look)
  })

  // Whoever comes back from Cloudflare or a DNS provider may have it running by now, and whoever comes back from the plans
  // may have one.
  const needsPlan = !!answer?.namesNeedPlan
  useEffect(() => {
    const onVisible = () => {
      lookAgain(({ state }) => state !== EndpointState.WORKING)
      if (needsPlan && !document.hidden) load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [needsPlan, load])

  const hasPending = !!answer?.endpoints.some(isPending)
  useEffect(() => {
    if (!hasPending) return
    const timer = setInterval(() => lookAgain(isPending), LOOK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [hasPending])

  const add = async (address: string, kind: EndpointKind) => {
    if (!headers) return
    const { endpoint } = await endpointsRPC.create({ address, kind }, { headers }).catch(async err => {
      // The plan has ended since the list came in.
      if (errorReason(err) === 'ENDPOINT_NAME_NEEDS_PLAN') await load()
      throw err
    })
    const endpointKind = kind === EndpointKind.NAME ? 'name' : 'proxy'
    trackFeature({ featureId: 'own_domain.add', featureName: 'Add an own domain' }, { endpointKind })
    setAdding(false)
    if (!endpoint) return load()
    // A list that was asked for meanwhile may have it already.
    change(
      endpoints => (endpoints.some(e => e.id === endpoint.id) ? endpoints : [...endpoints, endpoint]),
      isName(endpoint) ? undefined : false,
    )
    // Another project may have brought the name to work, or something else may have it.
    if (isName(endpoint)) look(endpoint)
    // It runs already, so there is nothing to wait for but Pug's own look at it.
    else if (answer?.unlistedProxy) check(endpoint.id)
  }

  const remove = async (endpoint: Endpoint) => {
    if (!headers) return
    const { id } = endpoint
    setRemoving(ids => [...ids, id])
    try {
      await endpointsRPC.delete({ id }, { headers })
      const endpointKind = isName(endpoint) ? 'name' : 'proxy'
      trackFeature({ featureId: 'own_domain.remove', featureName: 'Remove an own domain' }, { endpointKind })
      change(endpoints => endpoints.filter(e => e.id !== id))
      // The banner above the page may be about this name.
      if (needsPlan && isName(endpoint)) reloadBilling({ force: true })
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
  const proxies = endpoints.filter(endpoint => !isName(endpoint))
  // The note on a proxy that isn't entered asks for its address, also beside a name.
  const hasForm = adding || !endpoints.length || !!answer?.unlistedProxy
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
      {/* Most projects have no address yet, and see the form. */}
      {!answer && !error && <AddressFormSkeleton {...lastSeen} />}
      {error && <LoadError message={error} retry={load} className={answer ? 'mb-4' : undefined} />}
      {answer?.unlistedProxy && <UnlistedProxy mayAdd={mayAdd} />}
      {endpoints.map(endpoint => (
        <EndpointRow
          key={endpoint.id}
          endpoint={endpoint}
          isLastProxy={proxies.length === 1 && proxies[0].id === endpoint.id}
          needsPlan={needsPlan}
          regularChecks={!!answer?.regularChecks}
          publicKey={publicKey}
          now={now}
          checking={checking.includes(endpoint.id)}
          asking={asking === endpoint.id}
          removing={removing.includes(endpoint.id)}
          onCheck={() => check(endpoint.id)}
          onAskRemove={() => setAsking(endpoint.id)}
          onRemove={() => remove(endpoint)}
          onKeep={() => setAsking(null)}
        />
      ))}
      {answer && mayAdd && (
        <div className={endpoints.length ? 'mt-4' : undefined}>
          {hasForm ? (
            <AddressForm
              hasNames={answer.namesEnabled}
              needsPlan={needsPlan}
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
