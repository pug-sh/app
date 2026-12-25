import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import type { ReactNode } from 'react'
import { signOutAtom } from '@/auth/auth.atoms'
import { appOrigin, isDemoHost, isDemoSessionAtom } from '@/auth/demo'

// Links to the app's origin, or signs out to the sign-in page (which doubles as sign-up) in a demo session the app's
// origin still holds from before the demo had its own.
export const DemoSignUpLink = ({ className, children }: { className?: string; children: ReactNode }) => {
  const signOut = useSetAtom(signOutAtom)
  if (isDemoHost()) {
    return (
      <a href={appOrigin()} className={className}>
        {children}
      </a>
    )
  }
  // Dropping the /p/:projectId URL is App's job, not this button's: see SessionUrlGuard.
  return (
    <button type="button" onClick={() => signOut()} className={className}>
      {children}
    </button>
  )
}

export const DemoBanner = () => {
  const isDemo = useAtomValue(isDemoSessionAtom)
  if (!isDemo) return null
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-2 border-b border-border bg-muted/40 px-page-gutter py-1.5 text-center text-xs">
      <span className="text-muted-foreground">
        <Trans>You're exploring a live, read-only demo of Pug.</Trans>
      </span>
      <DemoSignUpLink className="font-medium text-link underline-offset-4 hover:underline">
        <Trans>Sign up free →</Trans>
      </DemoSignUpLink>
    </div>
  )
}
