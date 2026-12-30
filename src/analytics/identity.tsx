import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useRef } from 'react'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { fetchMeAtom, meAtom, meStatusAtom } from '@/auth/auth.atoms'
import { isDemoSessionAtom } from '@/auth/demo'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { activeOrgAtom, activeProjectAtom, workspaceSettledAtom } from '@/data/workspace.atoms'
import { analyticsEnabled, type CustomerTraits, identifyCustomer, resetIdentity, setAnalyticsOptOut } from './pug'

// Not roleLabel, which follows the app's language: our own reports would split by it.
/* oxlint-disable lingui/no-unlocalized-strings -- our analytics stay English */
const ROLE_TRAIT: Record<OrgRole, string> = {
  [OrgRole.UNSPECIFIED]: '',
  [OrgRole.VIEWER]: 'Viewer',
  [OrgRole.MEMBER]: 'Member',
  [OrgRole.ADMIN]: 'Admin',
}
/* oxlint-enable lingui/no-unlocalized-strings */

// Keeps the SDK's identity in step with the session. Mounted from App.tsx alongside ThemeApplier,
// which is the pattern for a null-rendering effect that syncs a module to atom state.
//
// awaitWorkspace says whether WorkspaceBootstrap is mounted and therefore whether org/project are
// still on their way. It has to be told: a workspace that hasn't started and one that will never
// start look identical from the atoms (both 'idle'), and the difference is a routing fact App
// already knows. False is a shared dashboard or the consent page: no workspace is coming, so
// identify as soon as GetMe answers, with the email alone.
//
// A prop rather than an atom WorkspaceBootstrap sets on mount, and that's not a shortcut: this
// component renders first (App.tsx), so its effect would run before any such atom was written, read
// "no bootstrap coming", and identify on the spot, the very thing the gate below exists to stop. A
// prop is known at render time; an effect-written atom isn't.
const AnalyticsIdentity = ({ awaitWorkspace }: { awaitWorkspace: boolean }) => {
  const customerId = useAtomValue(customerIdAtom)
  const org = useAtomValue(activeOrgAtom)
  const project = useAtomValue(activeProjectAtom)
  const isDemo = useAtomValue(isDemoSessionAtom)
  const workspaceSettled = useAtomValue(workspaceSettledAtom)
  const me = useAtomValue(meAtom)
  const meStatus = useAtomValue(meStatusAtom)
  const fetchMe = useSetAtom(fetchMeAtom)

  // What we last sent, for the dedup. Kept apart from seenCustomerId because a session can end
  // before its identify goes out (a refresh rejected mid-bootstrap), and the SDK still holds the
  // externalId an earlier page stored, so whether to reset can't hang on whether we sent.
  const sentCustomerId = useRef<string | null>(null)
  const sentTraits = useRef<string | null>(null)
  // The last real (non-demo) account this page held: tells signed-out boot from sign-out, and a
  // trait refresh from an account switch.
  const seenCustomerId = useRef<string | null>(null)

  // Whoever is signed in is asked about first, on every page: only GetMe knows whether this account
  // opted out, and it brings the email. One expression for both effects: state it twice and a guard
  // added to the fetch leaves the gate waiting for a call that is no longer made.
  const asksMe = Boolean(customerId) && !isDemo && analyticsEnabled

  // Triggered off 'idle', not a ref of who we last fetched for: a teardown back to the same account
  // (another account and back, re-auth) resets the status, and a ref would skip it for the life of the page.
  useEffect(() => {
    if (!asksMe || meStatus !== 'idle') return
    fetchMe()
  }, [asksMe, meStatus, fetchMe])

  useEffect(() => {
    const previousCustomerId = seenCustomerId.current
    if (!customerId) {
      // Every sign-out resets: the button, a refresh the server rejects, another tab. A signed-out
      // boot doesn't, or it would clear the anonymous ID and leave the first identify() no
      // pre-sign-in history to merge.
      seenCustomerId.current = null
      if (previousCustomerId === null) return
      sentCustomerId.current = null
      sentTraits.current = null
      resetIdentity()
      return
    }

    // The demo signs everyone in as the same shared viewer account (snoop@pug.sh). Identifying it
    // would fuse every demo visitor into one profile AND merge each of their anonymous histories
    // into it: identify() sends the anonymous ID on its first call precisely so it can be
    // absorbed. Demo traffic stays anonymous instead, which is also the honest shape: these are
    // prospects, not one very busy user. Someone already identified keeps their identity through
    // the demo, so "a real customer went and poked at the demo" still shows up.
    if (isDemo) return
    seenCustomerId.current = customerId

    // An account switch with no sign-out in between: applySessionAtom explicitly supports this
    // (a magic link for another account while signed in). The SDK holds identity until told
    // otherwise, so without this the new user inherits the previous user's session. Ahead of the
    // settle gate below on purpose: track() stamps the distinct ID at call time, so waiting for the
    // new workspace would bill the new user's first events to the account they just left.
    if (previousCustomerId && previousCustomerId !== customerId) {
      resetIdentity()
      sentCustomerId.current = null
      sentTraits.current = null
    }

    // No answer identifies nobody, a failed GetMe included. The visit stays under the ID this browser
    // holds, and the next answer (the account menu, the Account tab, the next page load) catches up.
    if (!asksMe || !me) return
    // Ahead of the settle gate: the SDK holds events back for a few seconds only, and drops them here.
    setAnalyticsOptOut(me.analyticsOptedOut)
    if (me.analyticsOptedOut) {
      // The SDK no longer knows who this is, so an opt-in on the same page has to state the same traits again.
      sentCustomerId.current = null
      sentTraits.current = null
      return
    }

    // Bootstrap resolves the org, then the project, a render apart. Each of those states is a real
    // change, so the dedup below (which only catches *repeats*) would let every one of them send.
    // Wait for the traits to stop moving and state them once.
    //
    // Nothing is lost by waiting. A device that has identified before resolves its distinct ID from
    // the stored external ID, so its events carry the customer either way; a first-time one stamps
    // the anonymous ID, which the first identify hands to the server to merge. A session that ends
    // before this fires is absorbed by the next one.
    if (awaitWorkspace && !workspaceSettled) return

    const traits: CustomerTraits = {
      ...(me.email && { email: me.email }),
      ...(org && { orgId: org.id, orgName: org.displayName, role: ROLE_TRAIT[org.role] ?? '' }),
      ...(project && { projectId: project.id, projectName: project.displayName }),
    }

    // Renames and org/project switches still land here as genuine changes; this only skips resends
    // of traits the server already has.
    const nextTraits = JSON.stringify(traits)
    if (sentCustomerId.current === customerId && sentTraits.current === nextTraits) return
    sentCustomerId.current = customerId
    sentTraits.current = nextTraits

    identifyCustomer(customerId, traits)
  }, [customerId, org, project, isDemo, awaitWorkspace, workspaceSettled, asksMe, me])

  return null
}

export default AnalyticsIdentity
