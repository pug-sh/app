import { plural } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { LogIn, UserPlus } from 'lucide-react'
import type { ComponentProps, ReactNode, Ref } from 'react'
import type { Org } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import type { MagicLinkInvitation } from '@/api/genproto/public/auth/v1/auth_pb'
import { Button } from '@/components/ui/button'
import { usePageHeld } from '@/hooks/use-page-held'
import { listParts } from '@/lib/intl'
import { AuthStatus } from './auth-status'
import type { LinkQuestion } from './link-question'
import { isSameAddress } from './requested-link'

// A name is kept as it was typed. A line break or a direction mark in it would rearrange the sentence around it.
const plainName = (name: string) =>
  name
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\p{Bidi_Control}/gu, '')
    .trim()

const Name = ({ children }: { children: ReactNode }) => (
  <bdi translate="no" className="wrap-anywhere">
    {children}
  </bdi>
)

const Address = ({ address }: { address: string }) => {
  const at = address.lastIndexOf('@')
  return (
    <Name>
      {address.slice(0, at)}
      {/* A long one breaks before its domain, and a short one stays on one line. */}
      {address.length > 28 && <wbr />}
      {address.slice(at)}
    </Name>
  )
}

const MAX_ORGS = 5

const OrgNames = ({ orgs, newName }: { orgs: Org[]; newName: string }) => {
  const isAlike = (name: string) => name.toLowerCase() === newName.toLowerCase()
  const names = [...new Set(orgs.map(org => plainName(org.displayName)))]
  // One that is called like the new org comes first, so that it is never among those that are only counted.
  const shown = [...names.filter(isAlike), ...names.filter(name => !isAlike(name))].slice(0, MAX_ORGS)
  const more = names.length - shown.length
  const parts = listParts(more > 0 ? [...shown, plural(more, { one: '# other', other: '# others' })] : shown)
  return parts.map(({ type, value }) =>
    type === 'element' && shown.includes(value) ? <Name key={value}>{value}</Name> : value,
  )
}

const Sender = ({
  invitation: { inviterDisplayName, inviterEmail },
  invited,
}: {
  invitation: MagicLinkInvitation
  /** The address the invite was sent to, where it isn't the reader's. */
  invited?: string
}) => {
  if (!inviterEmail) return <Trans>Pug can't tell who sent this invite.</Trans>
  const sender = <Address address={inviterEmail} />
  const address = invited && <Address address={invited} />
  const senderName = plainName(inviterDisplayName)
  const name = senderName && <Name>{senderName}</Name>
  if (name && address) {
    return (
      <Trans>
        {name} ({sender}) invited {address}.
      </Trans>
    )
  }
  if (name) {
    return (
      <Trans>
        {name} ({sender}) invited you.
      </Trans>
    )
  }
  if (address) {
    return (
      <Trans>
        {sender} invited {address}.
      </Trans>
    )
  }
  return <Trans>{sender} invited you.</Trans>
}

const NAMES_STAND_OUT = '[&_bdi]:font-medium [&_bdi]:text-foreground'

const Important = ({ children }: { children: ReactNode }) => (
  <span className="mt-3 block text-foreground">{children}</span>
)

const Small = ({ children }: { children: ReactNode }) => (
  <p className={`mt-6 text-xs text-muted-foreground ${NAMES_STAND_OUT}`}>{children}</p>
)

const Choice = ({ children, ...props }: ComponentProps<typeof Button>) => (
  <Button className="h-auto min-h-10 w-full py-2 whitespace-normal" {...props}>
    <span className="wrap-anywhere">{children}</span>
  </Button>
)

export const LinkQuestionScreen = ({
  question: { email, invitation, signedInAs, orgs = [] },
  titleRef,
  onSignIn,
  onStay,
  backToSignIn,
}: {
  question: LinkQuestion
  titleRef: Ref<HTMLHeadingElement>
  onSignIn: () => void
  onStay: () => void
  backToSignIn: ReactNode
}) => {
  // A press that was meant for whatever was here a moment ago doesn't use the link.
  const held = usePageHeld(1000)

  const address = <Address address={email} />
  const account = signedInAs && <Address address={signedInAs} />
  const forAnother = signedInAs !== undefined && !isSameAddress(signedInAs, email)
  const newName = plainName(invitation?.orgDisplayName ?? '')
  const org = <Name>{newName}</Name>
  const orgNames = <OrgNames orgs={orgs} newName={newName} />

  const title = () => {
    if (!invitation) return <Trans>Sign in as {address}?</Trans>
    return account ? <Trans>Join {org}?</Trans> : <Trans>Join {org} on Pug</Trans>
  }

  const description = () => {
    if (!invitation) {
      if (!account) return <Trans>If someone else sent you this link, you'd be working in their account.</Trans>
      return (
        <Trans>
          You're signed in as {account}. If someone else sent you this link, you'd be working in their account.
        </Trans>
      )
    }
    return (
      <>
        <span className="block">
          <Sender invitation={invitation} invited={forAnother ? email : undefined} />
        </span>
        {forAnother && (
          <Important>
            <Trans>You're signed in as {account}.</Trans>
          </Important>
        )}
        {orgs.length > 0 && (
          <Important>
            <Trans>You're already in {orgNames}. This is a different organization.</Trans>
          </Important>
        )}
      </>
    )
  }

  // Staying is the first choice where the link would switch the account, and it never waits.
  const choices = () => {
    if (forAnother) {
      return (
        <>
          <Choice onClick={onStay}>
            <Trans>Stay signed in as {account}</Trans>
          </Choice>
          <Choice variant="outline" disabled={!held} onClick={onSignIn}>
            {invitation ? <Trans>Join as {address}</Trans> : <Trans>Sign in as {address}</Trans>}
          </Choice>
        </>
      )
    }
    return (
      <>
        <Choice disabled={!held} onClick={onSignIn}>
          {invitation ? <Trans>Join</Trans> : <Trans>Sign in</Trans>}
        </Choice>
        {account && (
          <Choice variant="outline" onClick={onStay}>
            <Trans>Not now</Trans>
          </Choice>
        )}
      </>
    )
  }

  return (
    <AuthStatus
      icon={invitation ? UserPlus : LogIn}
      title={<span className="block text-balance">{title()}</span>}
      titleRef={titleRef}
      description={<span className={`block text-pretty ${NAMES_STAND_OUT}`}>{description()}</span>}
    >
      <div className="mt-6 grid gap-2">{choices()}</div>
      {!invitation && !account && backToSignIn}
      {invitation && !forAnother && (
        <Small>{account ? <Trans>Signed in as {account}.</Trans> : <Trans>You'll sign in as {address}.</Trans>}</Small>
      )}
    </AuthStatus>
  )
}
