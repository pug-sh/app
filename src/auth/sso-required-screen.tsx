import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { ShieldCheck } from 'lucide-react'
import { type ReactNode, type Ref, useEffect, useState } from 'react'
import { AuthProviderType, type SSORequired } from '@/api/genproto/public/auth/v1/auth_pb'
import { formatChoice } from '@/lib/intl'
import { AuthStatus } from './auth-status'
import { isGoogleProvider, providerKey } from './oidc'
import { OIDCSignInButton } from './oidc-sign-in-button'

// For a sign-in that went through a provider but didn't prove the domain, e.g. a personal Google
// account using a work address.
export const wrongAccountHint = (detail: SSORequired) => {
  const domain = <span translate="no">{detail.domain}</span>
  if (detail.providers.some(isGoogleProvider)) return <Trans>Use your {domain} Google Workspace account.</Trans>
  return <Trans>Use your {domain} account.</Trans>
}

export const SSORequiredScreen = ({
  detail,
  description,
  email,
  inviteToken,
  titleRef,
  onUseDifferentEmail,
}: {
  detail: SSORequired
  description?: ReactNode
  email?: string
  inviteToken?: string
  titleRef?: Ref<HTMLHeadingElement>
  onUseDifferentEmail: () => void
}) => {
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')

  // A provider redirect leaves `pending` set, and bfcache restores the page that way on Back.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(null)
    }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])

  const providers = detail.providers.filter(provider => provider.type === AuthProviderType.OIDC)
  const domain = <span translate="no">{detail.domain}</span>
  let title = <Trans>{domain} accounts sign in with SSO</Trans>
  if (providers.length > 0) {
    const names = <span translate="no">{formatChoice(providers.map(provider => provider.displayName))}</span>
    title = (
      <Trans>
        {domain} accounts sign in with {names}
      </Trans>
    )
  }
  // Names the customer's domain and connection, and this screen is outside <main>'s capture marker.
  return (
    <div data-pug-no-capture>
      <AuthStatus
        icon={ShieldCheck}
        title={title}
        titleRef={titleRef}
        description={providers.length > 0 ? description : t`Ask your administrator how to sign in.`}
      >
        <div className="mt-6 space-y-2">
          {providers.map(provider => (
            <OIDCSignInButton
              key={providerKey(provider)}
              provider={provider}
              options={{ loginHint: email, domain: detail.domain, inviteToken }}
              disabled={pending !== null}
              loading={pending === providerKey(provider)}
              onBegin={() => {
                setError('')
                setPending(providerKey(provider))
              }}
              onError={message => {
                setPending(null)
                setError(message)
              }}
            />
          ))}
        </div>
        {error && <p className="mt-4 rounded-md bg-destructive/5 px-3 py-2 text-sm text-negative">{error}</p>}
        <button
          type="button"
          className="mt-6 text-sm font-medium text-link underline-offset-4 hover:underline"
          onClick={onUseDifferentEmail}
        >
          <Trans>Use a different email</Trans>
        </button>
      </AuthStatus>
    </div>
  )
}
