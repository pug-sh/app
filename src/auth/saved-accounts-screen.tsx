import { Trans } from '@lingui/react/macro'
import type { ReactNode, Ref } from 'react'
import type { AuthProviderConfig } from '@/api/genproto/public/auth/v1/auth_pb'
import { SavedAccountRows, type SavedAccountRowsHandle } from './saved-account-rows'
import type { SavedAccount } from './saved-accounts'

// The sign-in page while it leads with saved accounts. The page owns every action and the one Turnstile widget,
// which renders into whichever view's container is mounted, so this view needs a container of its own.
export const SavedAccountsScreen = ({
  title,
  rowsRef,
  accounts,
  providers,
  pending,
  error,
  turnstileRef,
  footer,
  onUse,
  onForget,
  onAnotherAccount,
}: {
  title: string
  rowsRef?: Ref<SavedAccountRowsHandle>
  accounts: SavedAccount[]
  providers: AuthProviderConfig[]
  pending: string | null
  error: string
  turnstileRef?: Ref<HTMLDivElement>
  footer?: ReactNode
  onUse: (account: SavedAccount) => void
  onForget: (account: SavedAccount) => void
  onAnotherAccount: () => void
}) => (
  // Click autocapture sends the clicked element's innerText, and every row names an address.
  <div data-pug-no-capture>
    <h1 className="mb-6 text-center text-3xl tracking-tight">{title}</h1>
    <div className="space-y-4">
      <SavedAccountRows
        ref={rowsRef}
        accounts={accounts}
        providers={providers}
        pending={pending}
        onUse={onUse}
        onForget={onForget}
      />
      {/* Empty until Cloudflare wants a click, so it adds no gap. */}
      {turnstileRef && <div ref={turnstileRef} />}
      {error && <p className="rounded-md bg-destructive/5 px-3 py-2 text-sm text-negative">{error}</p>}
    </div>
    <div className="my-5 flex items-center gap-3">
      <div className="h-px flex-1 bg-border" />
      <span className="text-xs text-muted-foreground">
        <Trans>or</Trans>
      </span>
      <div className="h-px flex-1 bg-border" />
    </div>
    <div className="text-center">
      <button
        type="button"
        onClick={onAnotherAccount}
        disabled={pending !== null}
        className="text-sm font-medium text-link underline-offset-4 hover:underline disabled:opacity-50"
      >
        <Trans>Sign in with another account</Trans>
      </button>
    </div>
    {footer}
  </div>
)
