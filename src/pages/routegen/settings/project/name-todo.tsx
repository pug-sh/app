import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type ReactNode, useState } from 'react'
import { type Endpoint, EndpointProblem, EndpointState } from '@/api/genproto/dashboard/endpoints/v1/endpoints_pb'
import CopyableCode from '@/components/copyable-code'
import { cn } from '@/lib/utils'
import { EndpointCode, EventsHost, Small } from './endpoint-code'

const { WAITING, SECURING, READY, WORKING, QUIET, BROKEN } = EndpointState
const {
  UNREACHABLE,
  REFUSED,
  OTHER_ANSWER,
  OTHER_PUG,
  NO_RECORD,
  OTHER_TARGET,
  PROXIED,
  CERTIFICATE,
  CAA,
  NAME_REFUSED,
  INTERNAL,
} = EndpointProblem

// Cloudflare answers for the names, so a call fails in these ways only while the customer's own proxy there is on.
const IN_OWN_ACCOUNT = [UNREACHABLE, REFUSED, OTHER_ANSWER, OTHER_PUG]

// Cloudflare chooses who signs a name's certificate, and keeps to what the domain's CAA records allow. So a record for any
// one of those it works with is enough.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- what goes into DNS
const CAA_VALUE = '0 issue "letsencrypt.org"'

/** Whether a name whose record is right waits for something else than its certificate. */
export const isHeldUp = ({ problem }: Endpoint) => [NAME_REFUSED, INTERNAL, ...IN_OWN_ACCOUNT].includes(problem)

// An example in a sentence.
const Typed = ({ text }: { text: string }) => (
  <span translate="no" className="font-mono">
    {text}
  </span>
)

const Found = ({ alarming, children }: { alarming: boolean; children: ReactNode }) => (
  <p role="status" className={cn('text-xs', alarming ? 'text-negative' : 'text-muted-foreground')}>
    {children}
  </p>
)

const DnsRecord = ({ endpoint: { address, target } }: { endpoint: Endpoint }) => (
  <>
    <CopyableCode label={t`Type`} trackAs="DNS type" value="CNAME" />
    <CopyableCode label={t({ message: 'Name', context: 'a DNS record' })} trackAs="DNS name" value={address} />
    <CopyableCode label={t({ message: 'Target', context: 'a DNS record' })} trackAs="DNS target" value={target} />
  </>
)

// What is there instead of the record that a new name needs. That may serve something else, or every name of the domain
// if it is a wildcard, so nobody is told to change it.
const SeenInstead = ({ endpoint: { address, foundTarget, problem } }: { endpoint: Endpoint }) => {
  const name = <span translate="no">{address}</span>
  const found = <span translate="no">{foundTarget}</span>

  if (problem === NO_RECORD) {
    return (
      <Found alarming={false}>
        <Trans>We can't see the record yet. A new one can take a few minutes, sometimes hours.</Trans>
      </Found>
    )
  }
  if (problem === OTHER_TARGET) {
    return (
      <Found alarming>
        {foundTarget ? (
          <Trans>
            {name} leads to {found} now. If nothing else uses it, give it the record above instead. Otherwise pick
            another name.
          </Trans>
        ) : (
          <Trans>
            {name} leads somewhere else now. If nothing else uses it, give it the record above instead. Otherwise pick
            another name.
          </Trans>
        )}
      </Found>
    )
  }
  if (problem === PROXIED) {
    return (
      <Found alarming>
        <Trans>
          The record goes through Cloudflare's proxy, so we can't see where it leads. If it's the one above, set it to
          DNS only. If something else uses this name, pick another one.
        </Trans>
      </Found>
    )
  }
  return null
}

// What became of the record of a name that worked. The right one stands below it.
const LostRecord = ({ endpoint: { foundTarget, problem } }: { endpoint: Endpoint }) => {
  const found = <span translate="no">{foundTarget}</span>
  const usualHost = <EventsHost />

  if (problem === PROXIED) {
    return (
      <Trans>The record goes through Cloudflare's proxy, so we can't see where it leads. Set it to DNS only.</Trans>
    )
  }
  if (problem === NO_RECORD) {
    return (
      <Trans>
        Its DNS record is gone. Browsers send to {usualHost} meanwhile, where ad blockers may stop more events. Put the
        record back:
      </Trans>
    )
  }
  if (foundTarget) {
    return (
      <Trans>
        Its DNS record leads to {found} now. Browsers send to {usualHost} meanwhile, where ad blockers may stop more
        events. Change it back to this one:
      </Trans>
    )
  }
  return (
    <Trans>
      Its DNS record leads somewhere else now. Browsers send to {usualHost} meanwhile, where ad blockers may stop more
      events. Change it back to this one:
    </Trans>
  )
}

// What is in the way of a name whose record is right. Null for a problem that this build doesn't know.
const obstacleOf = (problem: EndpointProblem) => {
  if (problem === CAA) {
    return (
      <div>
        <Found alarming>
          <Trans>Your domain's CAA records don't allow our certificate. Add this one to them:</Trans>
        </Found>
        <CopyableCode label={t`Value`} trackAs="CAA value" value={CAA_VALUE} />
      </div>
    )
  }
  if (problem === NAME_REFUSED) {
    return (
      <Found alarming>
        <Trans>
          Cloudflare doesn't let it lead to Pug. If your domain is in a Cloudflare account of your own, somebody may
          have put a hold on it there.
        </Trans>
      </Found>
    )
  }
  if (problem === INTERNAL || problem === CERTIFICATE) {
    return (
      <Found alarming={false}>
        <Trans>
          Its DNS record is right, but Pug can't be reached there. That's on Pug's side, so there is nothing for you to
          do.
        </Trans>
      </Found>
    )
  }
  if (IN_OWN_ACCOUNT.includes(problem)) {
    return (
      <Found alarming>
        <Trans>
          Pug can't reach it. Its DNS record goes through your own Cloudflare account. Look there for what stops Pug's
          check, or set the record to DNS only.
        </Trans>
      </Found>
    )
  }
  return null
}

const Fold = ({ isOpen, onToggle, children }: { isOpen: boolean; onToggle: () => void; children: ReactNode }) => (
  <button
    type="button"
    aria-expanded={isOpen}
    onClick={onToggle}
    className="underline underline-offset-2 transition-colors hover:text-foreground"
  >
    {children}
  </button>
)

// A working name needs nothing but its record. That one and the code are there to look up.
const Kept = ({ endpoint, publicKey }: { endpoint: Endpoint; publicKey?: string }) => {
  const [open, setOpen] = useState<'record' | 'code' | null>(null)
  const toggle = (part: 'record' | 'code') => setOpen(open === part ? null : part)

  return (
    <div className="space-y-3 py-3 pl-4">
      <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
        <span>
          <Trans>Keep its DNS record.</Trans>
        </span>
        <Fold isOpen={open === 'record'} onToggle={() => toggle('record')}>
          {open === 'record' ? <Trans>Hide record</Trans> : <Trans>Show record</Trans>}
        </Fold>
        <Fold isOpen={open === 'code'} onToggle={() => toggle('code')}>
          {open === 'code' ? <Trans>Hide code</Trans> : <Trans>Show code</Trans>}
        </Fold>
      </p>
      {open === 'record' && (
        <div>
          <DnsRecord endpoint={endpoint} />
        </div>
      )}
      {open === 'code' && (
        <EndpointCode
          endpoint={endpoint}
          publicKey={publicKey}
          npm={<Trans>A site uses it with the two marked lines:</Trans>}
          script={<Trans>A site uses it with this script:</Trans>}
        />
      )}
    </div>
  )
}

/** What there is to do about a name on the customer's domain, and to know while it waits. */
export const NameTodo = ({
  endpoint,
  regularChecks,
  publicKey,
}: {
  endpoint: Endpoint
  regularChecks: boolean
  publicKey?: string
}) => {
  const { problem, state } = endpoint
  if (state === WORKING) return <Kept endpoint={endpoint} publicKey={publicKey} />

  const part = <Typed text="data" />
  const whole = <Typed text="data.example.com" />
  const isRecordWrong = [NO_RECORD, OTHER_TARGET, PROXIED].includes(problem)
  // The first certificate takes its time. One that is missing later is Pug's fault.
  const obstacle = state === SECURING && problem === CERTIFICATE ? null : obstacleOf(problem)
  return (
    <div className="space-y-4 py-3 pl-4 empty:hidden">
      {state === WAITING && (
        <div>
          <Small>
            <Trans>
              Add this record at your DNS provider and keep it there. On Cloudflare, set it to DNS only. If your
              provider adds your domain to the name itself, enter only the part before it, such as {part} for {whole}.
            </Trans>
          </Small>
          <DnsRecord endpoint={endpoint} />
        </div>
      )}
      {state === WAITING && <SeenInstead endpoint={endpoint} />}
      {state === SECURING &&
        (obstacle ?? (
          <Small>
            <Trans>This usually takes a few minutes.</Trans>
          </Small>
        ))}
      {(state === WAITING || state === SECURING) && (
        <Small>
          {regularChecks ? (
            <Trans>
              We keep checking and email you when it works, so you can close this page. Nothing changes on your site
              until you change its code.
            </Trans>
          ) : (
            <Trans>
              We keep checking while this page is open. Nothing changes on your site until you change its code.
            </Trans>
          )}
        </Small>
      )}
      {state === READY && (
        <EndpointCode
          endpoint={endpoint}
          publicKey={publicKey}
          npm={
            <Trans>Its DNS record is right, and it has a certificate. Now add the two marked lines to your site:</Trans>
          }
          script={
            <Trans>
              Its DNS record is right, and it has a certificate. Now put this in place of the Pug script on your site,
              and keep any options of your own:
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
      {state === BROKEN && isRecordWrong && (
        <div>
          <Found alarming={false}>
            <LostRecord endpoint={endpoint} />
          </Found>
          <DnsRecord endpoint={endpoint} />
        </div>
      )}
      {state === BROKEN && !isRecordWrong && obstacle}
      {state === BROKEN && (
        <Small>
          <Trans>
            If your site loads Pug only through this name, new visitors aren't counted until it works again.
          </Trans>
        </Small>
      )}
    </div>
  )
}
