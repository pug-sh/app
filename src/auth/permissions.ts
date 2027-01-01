import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { atom } from 'jotai'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { activeOrgAtom } from '@/data/workspace.atoms'
import { i18n } from '@/lib/language'

// Client-side mirror of the backend Casbin policy (pug: internal/core/authz/policy.go +
// resources.go). The server is the real enforcer: every guarded RPC re-checks the caller's
// role fresh from the DB, so this map only drives show/hide in the UI. Keep it in sync with
// policy.go; any drift is cosmetic-only (a hidden action that would have worked, or a visible
// one that returns PermissionDenied), never a security hole.
//
// Extending:
//  - New role: add it to the OrgRole proto enum + regenerate, then give it grants below. The
//    `Record<OrgRole, Grants>` on ROLE_GRANTS makes a missing role a compile error (deny-by-default
//    would otherwise silently hide everything for it). Wire inheritance in INHERITS.
//  - New resource/action: add it to the unions below, then grant it per role.
//  - Outgrowing a static mirror (dynamic/per-resource rules): swap the body of `grantsForRole`
//    for a Set hydrated from the backend (e.g. an implicit-permissions RPC). The
//    `can(action, resource)` interface and every call site stay identical.

// Mirror of authz.Resource (resources.go).
export type Resource =
  | 'org'
  | 'member'
  | 'invitation'
  | 'email_provider'
  | 'project'
  | 'domain'
  | 'api_key'
  | 'endpoint'
  | 'annotation'
  | 'goal'
  | 'saved_event'
  | 'idea'
  | 'dashboard'
  | 'insight'
  | 'insight_share'
  | 'activity'
  | 'profile'
  | 'usage'
  | 'billing'
  | 'tracking_health'

// Mirror of authz.Action (resources.go).
const ACTIONS = ['create', 'read', 'update', 'delete'] as const
export type Action = (typeof ACTIONS)[number]

// A role's DIRECT grants: each resource's permitted actions (`'all'` = full CRUD). Inherited
// grants are not repeated here; they come from INHERITS, mirroring Casbin's `g` rules.
type Grants = Partial<Record<Resource, readonly Action[] | 'all'>>

// Role hierarchy, mirroring the `g` grouping in policy.go (admin inherits member, member
// inherits viewer). Extend with e.g. `[OrgRole.OWNER]: OrgRole.ADMIN` when richer roles land.
const INHERITS: Partial<Record<OrgRole, OrgRole>> = {
  [OrgRole.ADMIN]: OrgRole.MEMBER,
  [OrgRole.MEMBER]: OrgRole.VIEWER,
}

// Direct grants per role. Total over OrgRole, so a newly added enum member fails to compile
// until its grants are declared.
const ROLE_GRANTS: Record<OrgRole, Grants> = {
  [OrgRole.UNSPECIFIED]: {},
  // Read-only role: sees everything a member can read (org, members, projects, API keys, and
  // all analytics objects) but authors nothing. No INHERITS entry: VIEWER is the floor.
  [OrgRole.VIEWER]: {
    org: ['read'],
    member: ['read'],
    project: ['read'],
    // Every role reads the key list: it is what the settings page shows, and a private key
    // is only ever returned masked.
    api_key: ['read'],
    endpoint: ['read'],
    annotation: ['read'],
    goal: ['read'],
    saved_event: ['read'],
    idea: ['read'],
    dashboard: ['read'],
    insight: ['read'],
    insight_share: ['read'],
    activity: ['read'],
    profile: ['read'],
    // Read-only for every role: the meter writes the usage tables, no RPC does, and UsageService
    // exposes GetUsage alone. Mirrors the backend registry, which puts it on the viewer floor.
    // Nothing in the UI reads this grant yet: Settings shows every role the event counts.
    usage: ['read'],
    // On the viewer floor beside usage: whoever notices a billing banner (allowance or failed payment)
    // is rarely the admin.
    billing: ['read'],
    // Read-only for every role: it reads events and writes nothing. Nothing in the UI reads this grant yet: every role
    // has the Tracking health tab.
    tracking_health: ['read'],
  },
  // Inherits VIEWER's reads (org/member/project + analytics) via INHERITS; adds full CRUD on
  // the analytics objects.
  [OrgRole.MEMBER]: {
    annotation: 'all',
    goal: 'all',
    saved_event: 'all',
    // Testing an idea is an update.
    idea: 'all',
    dashboard: 'all',
    insight: 'all',
    insight_share: 'all',
    activity: 'all',
    profile: 'all',
  },
  [OrgRole.ADMIN]: {
    org: 'all',
    member: 'all',
    invitation: 'all',
    email_provider: 'all',
    project: 'all',
    // Reads included: a pending domain's TXT value is a live claim token.
    domain: 'all',
    // Minting a credential for a whole project is an administrative act, so create/delete sit
    // here rather than with MEMBER (read comes from VIEWER via INHERITS). Not `'all'`: the
    // backend defines no update action for a key, which is created and revoked, never edited.
    api_key: ['create', 'delete'],
    // Pug believes what an entered proxy says about its visitors. Updating one is having Pug check it.
    endpoint: 'all',
    // Checkout spends money and the portal reaches invoices. Not `'all'`: the backend defines no
    // update or delete on billing, since an entitlement is written by `pug billing`, never over the wire.
    billing: ['create'],
  },
}

const grantKey = (action: Action, resource: Resource) => `${resource}:${action}`

// Flatten a role's direct + inherited grants into a set of "resource:action" keys. Roles are
// static, so resolve once per role and memoize. `current` must be `OrgRole | undefined`:
// INHERITS lookups end the walk with undefined.
const resolvedCache = new Map<OrgRole, ReadonlySet<string>>()

const resolveGrants = (role: OrgRole) => {
  const keys = new Set<string>()
  const seen = new Set<OrgRole>()
  let current: OrgRole | undefined = role
  // `seen` guards against an accidental INHERITS cycle (a future edit making A inherit B and B
  // inherit A), which would otherwise spin forever at module load.
  while (current !== undefined && !seen.has(current)) {
    seen.add(current)
    const grants = ROLE_GRANTS[current]
    for (const resource of Object.keys(grants) as Resource[]) {
      const actions = grants[resource]
      const list = actions === 'all' ? ACTIONS : (actions ?? [])
      for (const action of list) keys.add(grantKey(action, resource))
    }
    current = INHERITS[current]
  }
  return keys
}

const grantsForRole = (role: OrgRole) => {
  let cached = resolvedCache.get(role)
  if (!cached) {
    // proto3 enums are open: a role value off the wire may not be a declared key (e.g. a role
    // shipped backend-first). An unknown role gets no grants (deny-by-default), never a throw in
    // resolveGrants's Object.keys.
    cached = ROLE_GRANTS[role] ? resolveGrants(role) : new Set<string>()
    resolvedCache.set(role, cached)
  }
  return cached
}

// The signed-in user's role in the active org. The role rides on the Org message
// (OrgsService.List/Get) and is already in activeOrgAtom; there is no role in the JWT.
// Falls back to UNSPECIFIED (no grants) before an org is loaded.
export const currentRoleAtom = atom(get => get(activeOrgAtom)?.role ?? OrgRole.UNSPECIFIED)

// can(action, resource): the single authorization predicate the UI gates on. Re-derives
// when the active org changes; stable across unrelated re-renders.
export const canAtom = atom(get => {
  const grants = grantsForRole(get(currentRoleAtom))
  return (action: Action, resource: Resource) => grants.has(grantKey(action, resource))
})

// Human-readable role names for badges and role pickers. Total over OrgRole so a new role
// must declare a label (same compile-safety as ROLE_GRANTS). UNSPECIFIED (and any
// unrecognized role off the wire) has no label; call sites treat the empty string as
// "show no badge".
const ROLE_LABEL: Record<OrgRole, MessageDescriptor | null> = {
  [OrgRole.UNSPECIFIED]: null,
  [OrgRole.VIEWER]: msg`Viewer`,
  [OrgRole.MEMBER]: msg`Member`,
  [OrgRole.ADMIN]: msg`Admin`,
}

export const roleLabel = (role: OrgRole) => {
  const label = ROLE_LABEL[role]
  return label ? i18n._(label) : ''
}
