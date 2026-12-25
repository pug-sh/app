import { Trans } from '@lingui/react/macro'
import { KeyRound, Loader2 } from 'lucide-react'
import type { AuthProviderConfig } from '@/api/genproto/public/auth/v1/auth_pb'
import { Button } from '@/components/ui/button'
import { isGoogleProvider, type OIDCSignInOptions, oidcStartError, startOIDCSignIn } from './oidc'

export const OIDCSignInButton = ({
  provider,
  options,
  disabled,
  loading,
  onBegin,
  onError,
}: {
  provider: AuthProviderConfig
  options?: OIDCSignInOptions
  disabled: boolean
  loading: boolean
  onBegin: () => void
  onError: (message: string) => void
}) => {
  const isGoogle = isGoogleProvider(provider)

  const begin = async () => {
    onBegin()
    try {
      await startOIDCSignIn(provider, options)
    } catch (error) {
      console.error('OIDC sign-in redirect failed', error)
      onError(oidcStartError(provider, error))
    }
  }

  const mark = isGoogle ? (
    <img src="/google.svg" alt="" aria-hidden className="size-[18px]" />
  ) : (
    <KeyRound aria-hidden />
  )

  const name = <span translate="no">{provider.displayName}</span>
  return (
    <Button type="button" variant="outline" className="h-10 w-full" disabled={disabled || loading} onClick={begin}>
      {loading ? <Loader2 className="animate-spin" /> : mark}
      <span>
        <Trans>Continue with {name}</Trans>
      </span>
    </Button>
  )
}
