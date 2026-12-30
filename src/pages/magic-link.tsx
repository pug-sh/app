import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { AlertCircle } from 'lucide-react'
import { type ReactNode, useEffect, useEffectEvent, useState } from 'react'
import { useLocation } from 'wouter'
import type { SSORequired } from '@/api/genproto/public/auth/v1/auth_pb'
import { completeMagicLinkAtom, isAuthenticatedAtom } from '@/auth/auth.atoms'
import { AuthPending, AuthStatus } from '@/auth/auth-status'
import { framedRefusal, isFramed } from '@/auth/framed'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { checkLinkAtom, type LinkCheck } from '@/auth/link-question'
import { LinkQuestionScreen } from '@/auth/link-question-screen'
import { SSORequiredScreen } from '@/auth/sso-required-screen'
import { Button } from '@/components/ui/button'

// Each heading takes the place of a spinner or a pressed button, so a screen reader would say nothing of it otherwise.
const takeFocus = (heading: HTMLHeadingElement | null) => heading?.focus()

const Refusal = ({ title, description, children }: { title: string; description: string; children?: ReactNode }) => (
  <AuthStatus icon={AlertCircle} tone="negative" title={title} titleRef={takeFocus} description={description}>
    {children}
  </AuthStatus>
)

// What comes before the link is used. Only this looks at who is signed in, so that signing in doesn't start it over.
const BeforeSignIn = ({
  token,
  onSignIn,
  onStay,
  backToSignIn,
}: {
  token: string
  onSignIn: () => void
  onStay: () => void
  backToSignIn: ReactNode
}) => {
  const checkLink = useSetAtom(checkLinkAtom)
  const [check, setCheck] = useState<LinkCheck | null>(null)

  const settle = useEffectEvent((answer: LinkCheck) => {
    if (answer.kind === 'sign-in') onSignIn()
    else setCheck(answer)
  })

  useEffect(() => {
    if (check) return
    let cancelled = false
    checkLink({ token }).then(answer => {
      if (!cancelled) settle(answer)
    })
    return () => {
      cancelled = true
    }
  }, [check, token, checkLink])

  switch (check?.kind) {
    case 'ask':
      return (
        <LinkQuestionScreen
          question={check.question}
          titleRef={takeFocus}
          onSignIn={onSignIn}
          onStay={onStay}
          backToSignIn={backToSignIn}
        />
      )
    case 'refused':
      return (
        <Refusal title={t`Couldn't sign you in`} description={check.error}>
          {backToSignIn}
        </Refusal>
      )
    case 'failed':
      return (
        <Refusal title={t`Couldn't sign you in`} description={t`Something went wrong. Try again.`}>
          <Button variant="outline" className="mt-6 h-10" onClick={() => setCheck(null)}>
            <Trans>Try again</Trans>
          </Button>
        </Refusal>
      )
    default:
      return <AuthPending />
  }
}

type View =
  | { kind: 'before' }
  | { kind: 'signing-in' }
  | { kind: 'refused'; error: string }
  | { kind: 'sso'; detail: SSORequired }

const MagicLink = () => {
  const token = new URLSearchParams(window.location.search).get('token') ?? ''
  const completeMagicLink = useSetAtom(completeMagicLinkAtom)
  const isSignedIn = useAtomValue(isAuthenticatedAtom)
  const customerId = useAtomValue(customerIdAtom)
  const [, navigate] = useLocation()
  const [view, setView] = useState<View>({ kind: 'before' })

  // In place of the link, so that Back doesn't open it again.
  const openApp = () => navigate('/overview', { replace: true })

  const signIn = async () => {
    setView({ kind: 'signing-in' })
    const res = await completeMagicLink({ token })
    if (res.ok) openApp()
    else if (res.ssoRequired) setView({ kind: 'sso', detail: res.ssoRequired })
    else setView({ kind: 'refused', error: res.error })
  }

  const backToSignIn = (
    <button
      type="button"
      onClick={() => navigate('/')}
      className="mt-6 text-sm font-medium text-link underline-offset-4 hover:underline"
    >
      <Trans>Back to sign in</Trans>
    </button>
  )

  const content = () => {
    if (isFramed()) return <Refusal {...framedRefusal()} />
    if (!token) {
      return (
        <Refusal title={t`Invalid link`} description={t`This link is missing its token. Request a new one.`}>
          {backToSignIn}
        </Refusal>
      )
    }
    switch (view.kind) {
      case 'before':
        return (
          <BeforeSignIn
            // Another tab can change the account, and what this asks is about the one that is signed in.
            key={isSignedIn ? customerId : 'signed-out'}
            token={token}
            onSignIn={signIn}
            onStay={openApp}
            backToSignIn={backToSignIn}
          />
        )
      case 'signing-in':
        return <AuthPending label={t`Signing you in…`} />
      // The server left the link unused, so an invite is accepted by the SSO sign-in instead.
      case 'sso': {
        const { detail } = view
        const domain = <span translate="no">{detail.domain}</span>
        let description = <Trans>Email links are turned off for {domain}.</Trans>
        if (detail.invite) description = <Trans>Sign in to accept your invite.</Trans>
        return (
          <SSORequiredScreen
            detail={detail}
            description={description}
            inviteToken={detail.invite ? token : undefined}
            titleRef={takeFocus}
            onUseDifferentEmail={() => navigate('/')}
          />
        )
      }
      case 'refused':
        return (
          <Refusal title={t`Couldn't sign you in`} description={view.error}>
            {backToSignIn}
          </Refusal>
        )
    }
  }

  // The page names people and their orgs, and this canvas is outside <main>'s capture marker.
  return <div data-pug-no-capture>{content()}</div>
}

export default MagicLink
