import { create } from '@bufbuild/protobuf'
import { createStore } from 'jotai'
import { describe, expect, it } from 'vitest'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { activeOrgAtom } from '@/data/workspace.atoms'
import { canAtom } from './permissions'

const can = (role: OrgRole) => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'A', role }))
  return store.get(canAtom)
}

describe('billing grants', () => {
  // Whoever notices the quota banner is rarely the admin, so the read sits on the viewer floor,
  // and the surfaces gate on it, so a wrong answer here hides the meter from everyone.
  it.each([OrgRole.VIEWER, OrgRole.MEMBER, OrgRole.ADMIN])('lets role %s read billing', role => {
    expect(can(role)('read', 'billing')).toBe(true)
  })

  // Checkout spends money and the portal reaches invoices.
  it('lets only an admin start one', () => {
    expect(can(OrgRole.ADMIN)('create', 'billing')).toBe(true)
    expect(can(OrgRole.MEMBER)('create', 'billing')).toBe(false)
    expect(can(OrgRole.VIEWER)('create', 'billing')).toBe(false)
  })

  // An entitlement is written by `pug billing`, never over the wire.
  it('grants no update or delete to anyone', () => {
    for (const role of [OrgRole.VIEWER, OrgRole.MEMBER, OrgRole.ADMIN]) {
      expect(can(role)('update', 'billing')).toBe(false)
      expect(can(role)('delete', 'billing')).toBe(false)
    }
  })

  // Deny-by-default: a role off the wire this build does not know must not read billing.
  it('grants nothing before a role is known', () => {
    expect(can(OrgRole.UNSPECIFIED)('read', 'billing')).toBe(false)
  })
})

describe('annotation grants', () => {
  // Every role sees the notes on its charts.
  it('lets a viewer read notes but not write them', () => {
    expect(can(OrgRole.VIEWER)('read', 'annotation')).toBe(true)
    expect(can(OrgRole.VIEWER)('create', 'annotation')).toBe(false)
    expect(can(OrgRole.VIEWER)('update', 'annotation')).toBe(false)
    expect(can(OrgRole.VIEWER)('delete', 'annotation')).toBe(false)
  })

  it.each(['create', 'update', 'delete'] as const)('lets a member %s a note', action => {
    expect(can(OrgRole.MEMBER)(action, 'annotation')).toBe(true)
  })
})

describe('goal grants', () => {
  // Notes name the goals for everyone, and picking them is the team's.
  it('lets a viewer read goals but not write them', () => {
    expect(can(OrgRole.VIEWER)('read', 'goal')).toBe(true)
    for (const action of ['create', 'update', 'delete'] as const) {
      expect(can(OrgRole.VIEWER)(action, 'goal')).toBe(false)
    }
  })

  it.each(['create', 'update', 'delete'] as const)('lets a member %s a goal', action => {
    expect(can(OrgRole.MEMBER)(action, 'goal')).toBe(true)
  })
})

describe('own domain grants', () => {
  it.each([OrgRole.VIEWER, OrgRole.MEMBER])('lets role %s see how the proxies are doing, and no more', role => {
    expect(can(role)('read', 'endpoint')).toBe(true)
    for (const action of ['create', 'update', 'delete'] as const) {
      expect(can(role)(action, 'endpoint')).toBe(false)
    }
  })

  // Pug believes what an entered proxy says about its visitors.
  it.each(['create', 'update', 'delete'] as const)('lets an admin %s one', action => {
    expect(can(OrgRole.ADMIN)(action, 'endpoint')).toBe(true)
  })
})

describe('saved event grants', () => {
  // Everyone picks them in charts, and making them is the team's.
  it('lets a viewer read saved events but not write them', () => {
    expect(can(OrgRole.VIEWER)('read', 'saved_event')).toBe(true)
    for (const action of ['create', 'update', 'delete'] as const) {
      expect(can(OrgRole.VIEWER)(action, 'saved_event')).toBe(false)
    }
  })

  it.each(['create', 'update', 'delete'] as const)('lets a member %s one', action => {
    expect(can(OrgRole.MEMBER)(action, 'saved_event')).toBe(true)
  })
})

describe('tracking health grants', () => {
  it.each([OrgRole.VIEWER, OrgRole.MEMBER, OrgRole.ADMIN])('lets role %s read it, and no more', role => {
    expect(can(role)('read', 'tracking_health')).toBe(true)
    for (const action of ['create', 'update', 'delete'] as const) {
      expect(can(role)(action, 'tracking_health')).toBe(false)
    }
  })
})
