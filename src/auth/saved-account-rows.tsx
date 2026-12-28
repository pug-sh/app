import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { ArrowRight, KeyRound, Loader2, Lock, Mail, X } from 'lucide-react'
import { type Ref, useImperativeHandle, useRef } from 'react'
import type { AuthProviderConfig } from '@/api/genproto/public/auth/v1/auth_pb'
import { Button } from '@/components/ui/button'
import { isGoogleProvider } from './oidc'
import type { SavedAccount } from './saved-accounts'

// The page's pending key for a row, so its mark turns into the spinner as a provider button's does.
export const savedAccountKey = (account: SavedAccount) => `saved:${account.customerId}`

// The row's name and mark, which say how it signs in. A provider no longer in the config goes unnamed, without Google's
// mark.
const signInVia = (account: SavedAccount, providers: AuthProviderConfig[]) => {
  const { email } = account
  if (account.method === 'magic_link') {
    return { name: t`Continue as ${email} with an email link`, mark: <Mail aria-hidden /> }
  }
  if (account.method === 'password')
    return { name: t`Continue as ${email} with a password`, mark: <Lock aria-hidden /> }
  if (account.connectionId) return { name: t`Continue as ${email} with SSO`, mark: <KeyRound aria-hidden /> }

  const provider = providers.find(candidate => candidate.id === account.providerId)
  const providerName = provider?.displayName
  const name = providerName ? t`Continue as ${email} with ${providerName}` : t`Continue as ${email}`
  if (provider && isGoogleProvider(provider)) {
    return { name, mark: <img src="/google.svg" alt="" aria-hidden className="size-[18px]" /> }
  }
  return { name, mark: <KeyRound aria-hidden /> }
}

// For the page to put focus on a row once the control that had it has gone.
export type SavedAccountRowsHandle = { focusRow: (index: number) => void }

export const SavedAccountRows = ({
  ref,
  accounts,
  providers,
  pending,
  onUse,
  onForget,
}: {
  ref?: Ref<SavedAccountRowsHandle>
  accounts: SavedAccount[]
  providers: AuthProviderConfig[]
  pending: string | null
  onUse: (account: SavedAccount) => void
  onForget: (account: SavedAccount) => void
}) => {
  const rowButtons = useRef<(HTMLButtonElement | null)[]>([])
  useImperativeHandle(ref, () => ({ focusRow: index => rowButtons.current[index]?.focus() }), [])

  return (
    <ul className="space-y-2">
      {accounts.map((account, index) => {
        const key = savedAccountKey(account)
        const { email } = account
        const { name, mark } = signInVia(account, providers)
        const lastUsed = index === 0
        return (
          <li key={key} className="flex items-center gap-2">
            {/* min-w-0 lets the row shrink below a long address, which truncate then cuts short. Without it the
                address pushes the × off the row. */}
            <Button
              ref={button => {
                rowButtons.current[index] = button
              }}
              type="button"
              variant="outline"
              className="h-10 min-w-0 flex-1 justify-start gap-2.5 px-3"
              aria-label={lastUsed ? t`${name}, last used` : name}
              disabled={pending !== null}
              onClick={() => onUse(account)}
            >
              {pending === key ? <Loader2 className="animate-spin" /> : mark}
              <span translate="no" className="truncate" title={email}>
                {email}
              </span>
              {lastUsed && (
                <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-link">
                  <Trans context="the account signed in with last">Last used</Trans>
                </span>
              )}
              <ArrowRight aria-hidden className="ml-auto text-muted-foreground" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="text-faint hover:text-foreground"
              aria-label={t`Forget ${email}`}
              disabled={pending !== null}
              onClick={() => onForget(account)}
            >
              <X aria-hidden />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
