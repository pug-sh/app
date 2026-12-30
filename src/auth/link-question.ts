import { Code, ConnectError } from '@connectrpc/connect'
import { atom } from 'jotai'
import type { Org } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import type { DescribeMagicLinkResponse, MagicLinkInvitation } from '@/api/genproto/public/auth/v1/auth_pb'
import { authRPCAtom, customersRPCAtom, orgsRPCAtom } from '@/api/rpc'
import { invalidLinkError, isAuthenticatedAtom } from './auth.atoms'
import { isRequestedLink, isSameAddress } from './requested-link'

export type LinkQuestion = {
  /** The address the link signs in. */
  email: string
  invitation?: MagicLinkInvitation
  /** The address that is signed in here already. */
  signedInAs?: string
  /** The orgs of the account that is signed in, for an invite sent to its address. */
  orgs?: Org[]
}

export type LinkCheck =
  | { kind: 'sign-in' }
  | { kind: 'ask'; question: LinkQuestion }
  | { kind: 'refused'; error: string }
  | { kind: 'failed' }

// Nothing is on the page until these have answered.
const DEADLINE = { timeoutMs: 10_000 }

/** Whether an email link signs in at once or its page asks first. The link stays unused. */
export const checkLinkAtom = atom(null, async (get, _set, { token }: { token: string }): Promise<LinkCheck> => {
  const me = get(isAuthenticatedAtom) ? get(customersRPCAtom).getMe({}, DEADLINE) : undefined
  // It is awaited only once the link turns out to be good.
  me?.catch(() => {})

  let link: DescribeMagicLinkResponse
  try {
    link = await get(authRPCAtom).describeMagicLink({ token }, DEADLINE)
  } catch (err) {
    const code = err instanceof ConnectError ? err.code : undefined
    // A server without this call. Its links sign in at once, as they always have.
    if (code === Code.Unimplemented) return { kind: 'sign-in' }
    if (code === Code.InvalidArgument) return { kind: 'refused', error: invalidLinkError() }
    console.error('describeMagicLink failed', err)
    return { kind: 'failed' }
  }

  const { email, invitation } = link
  if (!invitation && isRequestedLink(email)) return { kind: 'sign-in' }
  if (!me) return { kind: 'ask', question: { email, invitation } }

  try {
    const { email: signedInAs } = await me
    if (!isSameAddress(signedInAs, email)) return { kind: 'ask', question: { email, invitation, signedInAs } }
    if (!invitation) return { kind: 'sign-in' }
    const { orgs } = await get(orgsRPCAtom).list({}, DEADLINE)
    if (orgs.some(org => org.id === invitation.orgId)) return { kind: 'sign-in' }
    return { kind: 'ask', question: { email, invitation, signedInAs, orgs } }
  } catch (err) {
    console.error('Loading the signed-in account failed', err)
    return { kind: 'failed' }
  }
})
