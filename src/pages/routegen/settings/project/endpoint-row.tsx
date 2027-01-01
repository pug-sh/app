import { Trans } from '@lingui/react/macro'
import type { ComponentProps, ReactNode } from 'react'
import { type Endpoint, EndpointProblem, EndpointState } from '@/api/genproto/dashboard/endpoints/v1/endpoints_pb'
import { Can } from '@/auth/can'
import BusyLabel from '@/components/busy-label'
import HoverSwap from '@/components/hover-swap'
import StatusLabel from '@/components/status-label'
import { Button } from '@/components/ui/button'
import { formatRelative } from '@/hooks/use-relative-time'
import { formatLocal } from '@/lib/intl'
import { formatDateTime, tsToDate, validDate } from '@/lib/timestamp'
import { RemoveControl } from '../organization/domain-row'
import { EVENTS_URL } from '../server-url'
import { EndpointCode, Small } from './endpoint-code'
import { isName } from './endpoint-kind'
import { isHeldUp, NameTodo } from './name-todo'
import { DeployProxy, PROXY_SETTING, ProxySteps } from './proxy-steps'

const { WAITING, SECURING, READY, WORKING, QUIET, BROKEN } = EndpointState

type Status = { tone: ComponentProps<typeof StatusLabel>['tone']; text: ReactNode }

// Null for a state that this build doesn't know.
const statusOf = (endpoint: Endpoint, now: number): Status | null => {
  const { state, eventTime, problemTime } = endpoint
  const event = validDate(tsToDate(eventTime))
  const since = validDate(tsToDate(problemTime))

  if (state === WAITING && isName(endpoint)) return { tone: 'caution', text: <Trans>Waiting for DNS</Trans> }
  if (state === WAITING) return { tone: 'caution', text: <Trans>Waiting for your proxy</Trans> }
  if (state === SECURING && isHeldUp(endpoint)) return { tone: 'caution', text: <Trans>Not working yet</Trans> }
  if (state === SECURING) return { tone: 'caution', text: <Trans>Getting a certificate</Trans> }
  if (state === READY) return { tone: 'positive', text: <Trans>Ready, no events yet</Trans> }
  if (state === WORKING && event) {
    const ago = <HoverSwap primary={formatRelative(event, now)} secondary={formatDateTime(event)} />
    return { tone: 'positive', text: <Trans>Working, last event {ago}</Trans> }
  }
  if (state === QUIET && event) {
    const day = formatLocal(event, { month: 'short', day: 'numeric' })
    return { tone: 'neutral', text: <Trans>No events since {day}</Trans> }
  }
  if (state === BROKEN && since) {
    const isToday = since.toDateString() === new Date(now).toDateString()
    const clock = formatLocal(since, { hour: '2-digit', minute: '2-digit', hour12: false })
    const time = isToday ? clock : formatDateTime(since)
    return { tone: 'negative', text: <Trans>Not working since {time}</Trans> }
  }
  return null
}

// What Pug's last call to a proxy found, in words that say what to do. Null for a problem that this build doesn't know.
const problemOf = (endpoint: Endpoint): ReactNode => {
  const { problem, state } = endpoint
  const address = <span translate="no">{endpoint.address}</span>

  if (problem === EndpointProblem.UNREACHABLE) {
    if (state === WAITING) return <Trans>We can't reach {address} yet.</Trans>
    return <Trans>We can't reach {address}.</Trans>
  }
  if (problem === EndpointProblem.REFUSED) {
    const path = endpoint.address.slice(endpoint.address.indexOf('/'))
    const paths = <span translate="no">{`${path}/*`}</span>
    return <Trans>Your site refuses Pug's check. If that is its bot protection, let {paths} through.</Trans>
  }
  if (problem === EndpointProblem.OTHER_ANSWER) {
    return (
      <Trans>
        Your site answers at {address}, but not the proxy. The route is missing, or it leads somewhere else.
      </Trans>
    )
  }
  if (problem === EndpointProblem.OTHER_PUG) {
    const setting = <span translate="no">{PROXY_SETTING}</span>
    const server = <span translate="no">{EVENTS_URL}</span>
    return (
      <Trans>
        Your proxy sends to another Pug. Set its {setting} to {server}.
      </Trans>
    )
  }
  if (problem === EndpointProblem.NO_VISITOR) {
    if (state === BROKEN) {
      return (
        <Trans>
          Your proxy answers, but it no longer tells Pug who the visitor is. So all visitors seem to be where the proxy
          is, and Pug may count many of them as one person or as bots. Put our proxy back:
        </Trans>
      )
    }
    return (
      <Trans>
        Your proxy answers, but it doesn't tell Pug who the visitor is. All visitors would seem to be where the proxy
        is, and Pug might count many of them as one person or as bots.
      </Trans>
    )
  }
  return null
}

// What there is to do about a proxy that doesn't work.
const ProxyTodo = ({
  endpoint,
  regularChecks,
  publicKey,
}: {
  endpoint: Endpoint
  regularChecks: boolean
  publicKey?: string
}) => {
  const { address, problem, state } = endpoint
  if (state === WORKING) return null
  // One call that failed says nothing about a proxy that has just answered. Three make it broken.
  const wrong = state === READY ? null : problemOf(endpoint)

  // Somebody has put another proxy in place of ours, whose route is still right.
  if (state === BROKEN && problem === EndpointProblem.NO_VISITOR) {
    return (
      <div className="py-3 pl-4">
        <p role="status" className="text-sm">
          {wrong}
        </p>
        <DeployProxy />
      </div>
    )
  }
  return (
    <div className="space-y-4 py-3 pl-4 empty:hidden">
      {wrong && (
        <p role="status" className="text-xs text-negative">
          {wrong}
        </p>
      )}
      {(state === WAITING || state === BROKEN) && <ProxySteps address={address} />}
      {/* One that sends to another Pug still answers, and no visitor is counted here, old or new. */}
      {state === BROKEN && problem !== EndpointProblem.OTHER_PUG && (
        <Small>
          <Trans>
            If your site loads Pug only through this proxy, new visitors aren't counted until it works again.
          </Trans>
        </Small>
      )}
      {state === WAITING && (
        <p className="text-xs text-muted-foreground">
          {regularChecks ? (
            <Trans>
              We keep checking and email you when it works, so you can close this page. Nothing changes on your site
              until you change its code.
            </Trans>
          ) : (
            <Trans>
              Once your proxy runs, press Check now. Nothing changes on your site until you change its code.
            </Trans>
          )}
        </p>
      )}
      {state === READY && (
        <EndpointCode
          endpoint={endpoint}
          publicKey={publicKey}
          npm={
            <Trans>
              Your proxy answers, and Pug can tell your visitors apart. Now add the two marked lines to your site:
            </Trans>
          }
          script={
            <Trans>
              Your proxy answers, and Pug can tell your visitors apart. Now put this in place of the Pug script on your
              site, and keep any options of your own:
            </Trans>
          }
        />
      )}
      {/* The visitors may well get through, so this is no reason to wait with the code. */}
      {state === WAITING && problem === EndpointProblem.REFUSED && (
        <EndpointCode
          endpoint={endpoint}
          publicKey={publicKey}
          npm={<Trans>Or see whether your visitors get through. Add the two marked lines to your site:</Trans>}
          script={
            <Trans>
              Or see whether your visitors get through. Put this in place of the Pug script on your site, and keep any
              options of your own:
            </Trans>
          }
        />
      )}
      {state === QUIET && (
        <EndpointCode
          endpoint={endpoint}
          publicKey={publicKey}
          npm={<Trans>If people still visit your site, check that it still has the two marked lines:</Trans>}
          script={<Trans>If people still visit your site, check that it still has this script:</Trans>}
        />
      )}
    </div>
  )
}

// What a removal leaves to do elsewhere. Several projects can have the same name, and the record of one that never worked
// may serve something else.
const Consequence = ({ endpoint }: { endpoint: Endpoint }) => {
  if (!isName(endpoint)) {
    return (
      <Trans>
        Your site still sends events through it, so change its code back first. Otherwise all visitors seem to be where
        the proxy is, and Pug may count many of them as one person or as bots.
      </Trans>
    )
  }
  if (endpoint.state === WORKING) {
    return (
      <Trans>
        Your site still sends events through it, so change its code back first. Otherwise ad blockers may stop more of
        its events, and none arrive if it loads Pug only through this name. Once it's removed here, delete its DNS
        record too, unless another project still uses it.
      </Trans>
    )
  }
  return (
    <Trans>
      If it's still in your site's code or in your DNS, remove it there too, unless another project or something else
      still uses it.
    </Trans>
  )
}

export const EndpointRow = ({
  endpoint,
  isLastProxy,
  needsPlan,
  regularChecks,
  publicKey,
  now,
  checking,
  asking,
  removing,
  onCheck,
  onAskRemove,
  onRemove,
  onKeep,
}: {
  endpoint: Endpoint
  // Whether it is the only proxy of the project.
  isLastProxy: boolean
  // Whether the organization has to have a paid plan before it can add a name.
  needsPlan: boolean
  // Whether Pug calls it without being asked, and sends the emails.
  regularChecks: boolean
  publicKey?: string
  now: number
  checking: boolean
  // Whether the question before a removal is open.
  asking: boolean
  removing: boolean
  onCheck: () => void
  onAskRemove: () => void
  onRemove: () => void
  onKeep: () => void
}) => {
  const { state } = endpoint
  const status = statusOf(endpoint, now)
  const address = <span translate="no">{endpoint.address}</span>
  // Pug believes proxies as long as the project has one. A name always has a DNS record to think of.
  const asksInBox = isName(endpoint) || (isLastProxy && state === WORKING)
  const Todo = isName(endpoint) ? NameTodo : ProxyTodo

  return (
    <div className="group" onMouseLeave={asking && !asksInBox ? onKeep : undefined}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/50 py-3">
        {/* On a phone it has a line to itself. It is never cut off, since the path at its end is what tells two apart. */}
        <span translate="no" className="min-w-0 basis-full font-mono text-sm wrap-anywhere sm:flex-1 sm:basis-48">
          {endpoint.address}
        </span>
        {/* A working one's time moves on, and a screen reader would read out every minute of it. */}
        <span role={state === WORKING ? undefined : 'status'} className="mr-auto flex">
          {status && (
            <StatusLabel tone={status.tone}>
              {/* One element, or the time in the text would stand apart from its words. */}
              <span>{status.text}</span>
            </StatusLabel>
          )}
        </span>
        {(state === WAITING || state === BROKEN) && (
          <Can action="update" resource="endpoint">
            <Button variant="outline" size="sm" className="shrink-0" onClick={onCheck} disabled={checking}>
              <BusyLabel busy={checking}>
                <Trans>Check now</Trans>
              </BusyLabel>
            </Button>
          </Can>
        )}
        <Can action="delete" resource="endpoint">
          <RemoveControl
            name={endpoint.address}
            confirming={asking && !asksInBox}
            removing={removing}
            onConfirm={onAskRemove}
            onRemove={onRemove}
            onCancel={onKeep}
          />
        </Can>
      </div>
      {asking && asksInBox ? (
        <div className="mt-3 rounded-md border border-border p-4">
          <p className="text-sm font-medium">
            <Trans>Remove {address}?</Trans>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            <Consequence endpoint={endpoint} />
          </p>
          {needsPlan && isName(endpoint) && (
            <p className="mt-1 text-xs text-muted-foreground">
              <Trans>You'd need a paid plan to add it again.</Trans>
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <Button variant="destructive" size="sm" onClick={onRemove} disabled={removing}>
              <BusyLabel busy={removing}>
                {state === WORKING ? <Trans>Remove anyway</Trans> : <Trans>Remove</Trans>}
              </BusyLabel>
            </Button>
            <Button variant="outline" size="sm" onClick={onKeep} disabled={removing}>
              <Trans>Keep it</Trans>
            </Button>
          </div>
        </div>
      ) : (
        <Todo endpoint={endpoint} regularChecks={regularChecks} publicKey={publicKey} />
      )}
    </div>
  )
}
