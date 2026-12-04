import { ArrowRight, KeyRound, Loader2, Lock, Mail, X } from 'lucide-react'
import { type Ref, useImperativeHandle, useRef } from 'react'
import type { AuthProviderConfig } from '@/api/genproto/public/auth/v1/auth_pb'
import { Button } from '@/components/ui/button'
import { isGoogleProvider } from './oidc'
import type { SavedAccount } from './saved-accounts'

// The page's pending key for a row, so its mark turns into the spinner as a provider button's does.
export const savedAccountKey = (account: SavedAccount) => `saved:${account.customerId}`

// How the row signs in, for its name and its mark. A provider no longer in the config gets neither a name nor
// Google's mark.
const signInVia = (account: SavedAccount, providers: AuthProviderConfig[]) => {
  if (account.method === 'magic_link') return { via: 'an email link', mark: <Mail aria-hidden /> }
  if (account.method === 'password') return { via: 'a password', mark: <Lock aria-hidden /> }
  if (account.connectionId) return { via: 'SSO', mark: <KeyRound aria-hidden /> }
  const provider = providers.find(candidate => candidate.id === account.providerId)
  if (provider && isGoogleProvider(provider)) {
    return { via: provider.displayName, mark: <img src="/google.svg" alt="" aria-hidden className="size-[18px]" /> }
  }
  return { via: provider?.displayName, mark: <KeyRound aria-hidden /> }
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
        const { via, mark } = signInVia(account, providers)
        const lastUsed = index === 0
        let name = `Continue as ${account.email}`
        if (via) name += ` with ${via}`
        if (lastUsed) name += ', last used'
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
              aria-label={name}
              disabled={pending !== null}
              onClick={() => onUse(account)}
            >
              {pending === key ? <Loader2 className="animate-spin" /> : mark}
              <span className="truncate" title={account.email}>
                {account.email}
              </span>
              {lastUsed && (
                <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-link">
                  Last used
                </span>
              )}
              <ArrowRight aria-hidden className="ml-auto text-muted-foreground" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="text-faint hover:text-foreground"
              aria-label={`Forget ${account.email}`}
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
