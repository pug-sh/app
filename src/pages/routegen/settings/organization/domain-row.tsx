import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Loader2, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { DomainStatus, DomainVerificationMethod, type OrgDomain } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import BusyLabel from '@/components/busy-label'
import CopyableCode from '@/components/copyable-code'
import StatusLabel from '@/components/status-label'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTakeBack } from '@/hooks/use-take-back'

export const RemoveControl = ({
  name,
  confirming,
  removing,
  onConfirm,
  onRemove,
  onCancel,
}: {
  name: string
  confirming: boolean
  removing: boolean
  onConfirm: () => void
  onRemove: () => void
  onCancel: () => void
}) => {
  const question = useTakeBack(confirming, onCancel)

  if (removing) return <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
  if (confirming) {
    return (
      <button
        ref={question}
        type="button"
        onClick={onRemove}
        className="shrink-0 text-xs font-medium text-negative underline-offset-2 hover:underline print:hidden"
      >
        <Trans>Remove?</Trans>
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={onConfirm}
      aria-label={t`Remove ${name}`}
      className="shrink-0 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-negative focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100 print:hidden"
    >
      <Trash2 className="size-3.5" />
    </button>
  )
}

export const DomainRow = ({
  domain,
  verifying,
  confirmingRemove,
  removing,
  onVerify,
  onConfirmRemove,
  onRemove,
  onCancelRemove,
  updatingSSO,
  onRequireSSO,
}: {
  domain: OrgDomain
  verifying: boolean
  confirmingRemove: boolean
  removing: boolean
  onVerify: () => void
  onConfirmRemove: () => void
  onRemove: () => void
  onCancelRemove: () => void
  updatingSSO: boolean
  onRequireSSO: (on: boolean) => void
}) => {
  const [recordOpen, setRecordOpen] = useState(false)
  const verified = domain.status === DomainStatus.VERIFIED
  const byOperator = domain.verificationMethod === DomainVerificationMethod.OPERATOR
  const domainName = domain.domain
  const name = <span translate="no">{domainName}</span>

  let recordHint = t`Add this TXT record at your DNS provider, and keep it there. DNS changes can take a few minutes to show up.`
  if (verified) recordHint = t`Keep its TXT record at your DNS provider.`

  return (
    <div className="group border-b border-border/50 py-3" onMouseLeave={onCancelRemove}>
      <div className="flex items-center gap-3">
        <span translate="no" className="min-w-0 flex-1 truncate font-mono text-sm">
          {domainName}
        </span>
        <RemoveControl
          name={domainName}
          confirming={confirmingRemove}
          removing={removing}
          onConfirm={onConfirmRemove}
          onRemove={onRemove}
          onCancel={onCancelRemove}
        />
        {verified ? (
          <StatusLabel tone="positive">{byOperator ? t`Verified by your administrator` : t`Verified`}</StatusLabel>
        ) : (
          <>
            <StatusLabel tone="caution">
              <Trans context="a domain">Pending</Trans>
            </StatusLabel>
            <Button variant="outline" size="sm" className="shrink-0" onClick={onVerify} disabled={verifying}>
              <BusyLabel busy={verifying}>
                <Trans>Verify now</Trans>
              </BusyLabel>
            </Button>
          </>
        )}
      </div>
      {/* The operator's word needs no record; a DNS one is re-checked whenever a setting grants or restricts more. */}
      {!byOperator && (
        <div className="mt-2 pl-4">
          <p className="mb-1 text-xs text-muted-foreground">
            <span>{recordHint}</span>
            {verified && (
              <button
                type="button"
                onClick={() => setRecordOpen(open => !open)}
                aria-expanded={recordOpen}
                className="ml-1.5 underline underline-offset-2 transition-colors hover:text-foreground"
              >
                {recordOpen ? t`Hide record` : t`Show record`}
              </button>
            )}
          </p>
          {(!verified || recordOpen) && (
            <>
              <CopyableCode label={t`TXT name`} trackAs="TXT name" value={domain.txtRecordName} />
              <CopyableCode label={t`TXT value`} trackAs="TXT value" value={domain.txtRecordValue} />
            </>
          )}
        </div>
      )}
      {verified && (
        <div className="mt-2 flex items-start justify-between gap-6 pl-4">
          <div className="min-w-0">
            <p className="text-sm font-medium">
              <Trans>Require SSO</Trans>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <Trans>
                {name} accounts must sign in through SSO. Passwords and email links stop working for them. People signed
                in another way are signed out within a day. So are SSO sessions started before Require SSO was
                available.
              </Trans>
            </p>
            {/* It has no admin exception, so before anyone has signed in through SSO it could lock everyone out. */}
            {!domain.requireSso && !domain.ssoSeen && (
              <p className="mt-1 text-xs text-muted-foreground">
                <Trans>Sign in once through SSO with an account on {name} to turn this on.</Trans>
              </p>
            )}
            {domain.ssoRequiredElsewhere && (
              <p className="mt-1 text-xs text-muted-foreground">
                <Trans>Also required by another organization that verified {name}.</Trans>
              </p>
            )}
          </div>
          <Switch
            className="mt-0.5 shrink-0"
            checked={domain.requireSso}
            disabled={updatingSSO || (!domain.requireSso && !domain.ssoSeen)}
            aria-label={t`Require SSO for ${domainName}`}
            onCheckedChange={onRequireSSO}
          />
        </div>
      )}
    </div>
  )
}
