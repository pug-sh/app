import { create, isFieldSet } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { createStore } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ListResponse, ListResponseSchema, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema, UpdateMetaRequestSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { lastAnswersAtom } from '@/hooks/use-last-answer'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { jwtFor } from '@/test/jwt'

const {
  batchGet,
  projectsCreate,
  projectsDelete,
  projectsUpdateMeta,
  orgsCreate,
  orgsList,
  orgsGet,
  orgsUpdateDisplayName,
} = vi.hoisted(() => ({
  batchGet: vi.fn(),
  projectsCreate: vi.fn(),
  projectsDelete: vi.fn(),
  projectsUpdateMeta: vi.fn(),
  orgsCreate: vi.fn(),
  orgsList: vi.fn(),
  orgsGet: vi.fn(),
  orgsUpdateDisplayName: vi.fn(),
}))

// The RPC atoms build real ConnectRPC clients over the app's transport at read time. Swap the two
// this module reads for hand-held fakes, so a test can decide when (and whether) a call resolves.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    projectsRPCAtom: atom({ batchGet, create: projectsCreate, delete: projectsDelete, updateMeta: projectsUpdateMeta }),
    orgsRPCAtom: atom({ create: orgsCreate, list: orgsList, get: orgsGet, updateDisplayName: orgsUpdateDisplayName }),
  }
})

vi.mock('@/network/load-validator', async importOriginal => {
  const { loadValidator } = await importOriginal<typeof import('@/network/load-validator')>()
  return { loadValidator: vi.fn(loadValidator) }
})

// The test runner's own zone would make the expected value depend on the machine.
vi.mock('@/lib/timezone', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/timezone')>()),
  browserTimezone: () => 'Asia/Kolkata',
}))

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const {
  activeOrgAtom,
  activeProjectAtom,
  bootstrapStatusAtom,
  canCreateOrgAtom,
  commitProjectsAtom,
  createOrgAtom,
  createProjectAtom,
  deleteProjectAtom,
  fetchOrgsAtom,
  fetchProjectsAtom,
  lastOrgIdAtom,
  openRememberedAtom,
  orgsAtom,
  projectsAtom,
  projectsLoadedAtom,
  recallWorkspaceAtom,
  refreshOrgsAtom,
  rememberWorkspaceAtom,
  renameOrgAtom,
  resetWorkspaceAtom,
  saveProjectThemeAtom,
  selectOrgAtom,
  workspaceErrorAtom,
  workspaceSettledAtom,
} = await import('./workspace.atoms')
const { recallWorkspace } = await import('./remembered')
const { trackEvent } = await import('@/analytics/pug')
const { loadValidator } = await import('@/network/load-validator')
const { jwtAtom } = await import('@/auth/jwt.atoms')
const { isDemoSessionAtom } = await import('@/auth/demo')

const org = (id: string) => create(OrgSchema, { id, displayName: id })
const project = (id: string) => create(ProjectSchema, { id, displayName: id })

const orgA = org('org-a')
const orgB = org('org-b')
const projectsOfA = [project('a1'), project('a2')]
const projectsOfB = [project('b1')]

// A batchGet whose resolution this test controls, so an org can change while it's still in flight.
const deferredBatchGet = () => {
  let settle!: (value: { projects: ReturnType<typeof project>[] }) => void
  let fail!: (err: Error) => void
  batchGet.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        settle = resolve
        fail = reject
      }),
  )
  return {
    settle: (projects: ReturnType<typeof project>[]) => settle({ projects }),
    fail: () => fail(new Error('down')),
  }
}

describe('fetchProjectsAtom', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('commits the list for the org that asked for it', async () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    batchGet.mockResolvedValueOnce({ projects: projectsOfA })

    await store.set(fetchProjectsAtom)

    expect(batchGet).toHaveBeenCalledWith({ orgId: 'org-a' })
    expect(store.get(projectsAtom)).toEqual(projectsOfA)
    expect(store.get(workspaceErrorAtom)).toBeNull()
  })

  it('keeps only the first in the demo, whose others are over or still being built', async () => {
    const store = createStore()
    store.set(isDemoSessionAtom, true)
    store.set(activeOrgAtom, orgA)
    batchGet.mockResolvedValueOnce({ projects: projectsOfA })

    await store.set(fetchProjectsAtom)

    expect(store.get(projectsAtom)).toEqual([projectsOfA[0]])
  })

  it('drops a response that lands after the org changed', async () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    const inFlightA = deferredBatchGet()
    const pendingA = store.set(fetchProjectsAtom)

    // The user switches to org B while A's list is still in flight, and B's own fetch starts.
    store.set(selectOrgAtom, orgB)
    batchGet.mockResolvedValueOnce({ projects: projectsOfB })
    const pendingB = store.set(fetchProjectsAtom)

    inFlightA.settle(projectsOfA)
    await Promise.all([pendingA, pendingB])

    expect(store.get(projectsAtom)).toEqual(projectsOfB)
  })

  it('never reports a settled workspace around the departed org while a stale list is landing', async () => {
    const store = createStore()
    store.set(bootstrapStatusAtom, 'ready')
    store.set(activeOrgAtom, orgA)
    const inFlightA = deferredBatchGet()
    const pendingA = store.set(fetchProjectsAtom)

    store.set(selectOrgAtom, orgB)
    inFlightA.settle(projectsOfA)
    await pendingA

    // Had A's response committed, it would have keyed A's list to B and let a default pick of an
    // org-A project read as settled, which is what analytics would then report against org B.
    expect(store.get(projectsAtom)).toEqual([])
    expect(store.get(workspaceSettledAtom)).toBe(false)
  })

  it('drops a failure that lands after the org changed, leaving no error against the live org', async () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    const inFlightA = deferredBatchGet()
    const pendingA = store.set(fetchProjectsAtom)

    store.set(selectOrgAtom, orgB)
    inFlightA.fail()
    await pendingA

    expect(store.get(workspaceErrorAtom)).toBeNull()
  })

  it('drops a response that lands after the workspace was torn down', async () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    const inFlightA = deferredBatchGet()
    const pendingA = store.set(fetchProjectsAtom)

    // Signing out mid-flight nulls the org, which is the same staleness the org check catches.
    store.set(resetWorkspaceAtom)
    inFlightA.settle(projectsOfA)
    await pendingA

    expect(store.get(projectsAtom)).toEqual([])
    expect(store.get(activeProjectAtom)).toBeNull()
  })
})

// The prefetch's commit half: same staleness rule as fetchProjectsAtom, but reachable on its own.
describe('commitProjectsAtom', () => {
  it('commits a list for the org that is still active', () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)

    expect(store.set(commitProjectsAtom, { orgId: 'org-a', projects: projectsOfA })).toBe(true)
    expect(store.get(projectsAtom)).toEqual(projectsOfA)
    expect(store.get(workspaceErrorAtom)).toBeNull()
  })

  it('drops a list whose org is no longer active', () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    store.set(selectOrgAtom, orgB)

    expect(store.set(commitProjectsAtom, { orgId: 'org-a', projects: projectsOfA })).toBe(false)
    expect(store.get(projectsAtom)).toEqual([])
  })

  it('drops a list that lands after the workspace was torn down', () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    store.set(resetWorkspaceAtom)

    expect(store.set(commitProjectsAtom, { orgId: 'org-a', projects: projectsOfA })).toBe(false)
    expect(store.get(projectsAtom)).toEqual([])
  })
})

describe('the workspace the last visit ended in', () => {
  const remembered = () => ({ org: org('org-a'), projects: [project('a1'), project('a2')] })
  const visited = () => {
    const store = createStore()
    store.set(jwtAtom, jwtFor('cust-1'))
    store.set(lastOrgIdAtom, 'org-a')
    store.set(activeOrgAtom, orgA)
    store.set(commitProjectsAtom, { orgId: 'org-a', projects: projectsOfA })
    store.set(rememberWorkspaceAtom)
    return store
  }

  it('is recalled for the bare address and for its own projects, not for a link to another', () => {
    const store = visited()
    expect(store.set(recallWorkspaceAtom, null)).toEqual({ org: orgA, projects: projectsOfA })
    expect(store.set(recallWorkspaceAtom, 'a2')).toEqual({ org: orgA, projects: projectsOfA })
    expect(store.set(recallWorkspaceAtom, 'b1')).toBeNull()
  })

  it('keeps a rename, and is gone once the workspace is torn down', async () => {
    const store = visited()
    await store.set(renameOrgAtom, { orgId: 'org-a', displayName: 'Renamed' })
    store.set(rememberWorkspaceAtom)
    expect(store.set(recallWorkspaceAtom, null)?.org.displayName).toBe('Renamed')

    store.set(resetWorkspaceAtom)
    store.set(lastOrgIdAtom, 'org-a')
    expect(store.set(recallWorkspaceAtom, null)).toBeNull()
  })

  it('opens at once, and leaves what comes back the same as it is', async () => {
    orgsGet.mockResolvedValue({ org: org('org-a') })
    batchGet.mockResolvedValue({ projects: [project('a1'), project('a2'), project('a3')] })
    const store = createStore()
    const last = remembered()

    const confirming = store.set(openRememberedAtom, last)
    expect(store.get(bootstrapStatusAtom)).toBe('ready')
    expect(store.get(projectsLoadedAtom)).toBe(true)
    store.set(activeProjectAtom, last.projects[0])
    expect(await confirming).toBeNull()

    // A page keyed on either would ask its questions again.
    expect(store.get(activeOrgAtom)).toBe(last.org)
    expect(store.get(activeProjectAtom)).toBe(last.projects[0])
    expect(store.get(projectsAtom).map(p => p.id)).toEqual(['a1', 'a2', 'a3'])
  })

  it('takes a rename from the answer', async () => {
    orgsGet.mockResolvedValue({ org: create(OrgSchema, { id: 'org-a', displayName: 'New org' }) })
    batchGet.mockResolvedValue({ projects: [create(ProjectSchema, { id: 'a1', displayName: 'New name' })] })
    const store = createStore()
    const last = remembered()

    const confirming = store.set(openRememberedAtom, last)
    store.set(activeProjectAtom, last.projects[0])
    expect(await confirming).toBeNull()

    expect(store.get(activeOrgAtom)?.displayName).toBe('New org')
    expect(store.get(activeProjectAtom)?.displayName).toBe('New name')
  })

  it('closes a project that is gone', async () => {
    orgsGet.mockResolvedValue({ org: org('org-a') })
    batchGet.mockResolvedValue({ projects: [project('a2')] })
    const store = createStore()
    const last = remembered()

    const confirming = store.set(openRememberedAtom, last)
    store.set(activeProjectAtom, last.projects[0])
    expect(await confirming).toBe('project')

    expect(store.get(activeProjectAtom)).toBeNull()
  })

  it('closes an org they were removed from, and forgets it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const refusal = new ConnectError('not a member of this org', Code.PermissionDenied)
    orgsGet.mockRejectedValue(refusal)
    batchGet.mockRejectedValue(refusal)
    const store = visited()

    expect(await store.set(openRememberedAtom, remembered())).toBe('org')

    expect(store.get(activeOrgAtom)).toBeNull()
    expect(store.get(bootstrapStatusAtom)).toBe('idle')
    expect(recallWorkspace('cust-1', 'org-a')).toBeNull()
  })

  it('asks once more for what a failed call left unchecked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = new ConnectError('unavailable', Code.Unavailable)
    orgsGet.mockRejectedValueOnce(down).mockResolvedValue({
      org: create(OrgSchema, { id: 'org-a', displayName: 'New org' }),
    })
    batchGet.mockRejectedValueOnce(down).mockResolvedValue({ projects: [project('a2')] })
    const store = createStore()
    const last = remembered()

    const confirming = store.set(openRememberedAtom, last)
    store.set(activeProjectAtom, last.projects[0])
    expect(await confirming).toBe('project')

    expect(store.get(activeOrgAtom)?.displayName).toBe('New org')
    expect(store.get(projectsAtom).map(p => p.id)).toEqual(['a2'])
  })

  it('stays up when the server can’t be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    orgsGet.mockRejectedValue(new Error('Failed to fetch'))
    batchGet.mockRejectedValue(new Error('Failed to fetch'))
    const store = createStore()
    const last = remembered()

    expect(await store.set(openRememberedAtom, last)).toBeNull()

    expect(store.get(bootstrapStatusAtom)).toBe('ready')
    expect(store.get(activeOrgAtom)).toBe(last.org)
    expect(store.get(projectsAtom)).toBe(last.projects)
  })

  it('drops an answer that lands on something newer', async () => {
    let land = (_: unknown) => {}
    orgsGet.mockReturnValue(new Promise(resolve => (land = resolve)))
    batchGet.mockResolvedValue({ projects: [project('a1')] })
    const store = createStore()

    const confirming = store.set(openRememberedAtom, remembered())
    store.set(selectOrgAtom, orgB)
    store.set(commitProjectsAtom, { orgId: 'org-b', projects: projectsOfB })
    land({ org: create(OrgSchema, { id: 'org-a', displayName: 'New org' }) })
    await confirming

    expect(store.get(activeOrgAtom)).toBe(orgB)
    expect(store.get(projectsAtom)).toBe(projectsOfB)
  })
})

describe('deleteProjectAtom', () => {
  it('leaves the org it was switched to alone when the delete lands late', async () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    store.set(commitProjectsAtom, { orgId: 'org-a', projects: projectsOfA })
    let landDelete = () => {}
    projectsDelete.mockReturnValueOnce(new Promise(resolve => (landDelete = () => resolve({}))))
    const pending = store.set(deleteProjectAtom, 'a1')

    store.set(selectOrgAtom, orgB)
    store.set(commitProjectsAtom, { orgId: 'org-b', projects: projectsOfB })
    store.set(activeProjectAtom, projectsOfB[0])
    landDelete()
    expect(await pending).toBe(false)

    expect(store.get(projectsAtom)).toEqual(projectsOfB)
    expect(store.get(activeProjectAtom)).toBe(projectsOfB[0])
    expect(store.get(projectsLoadedAtom)).toBe(true)
  })
})

describe('createProjectAtom', () => {
  it('lists the new project even when the refresh fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    store.set(commitProjectsAtom, { orgId: 'org-a', projects: projectsOfA })
    const created = project('a3')
    projectsCreate.mockResolvedValueOnce({ project: created })
    batchGet.mockRejectedValueOnce(new Error('down'))

    await store.set(createProjectAtom, 'a3')

    expect(store.get(projectsAtom)).toEqual([...projectsOfA, created])
  })

  it.each([
    ['succeeds', () => batchGet.mockResolvedValueOnce({ projects: [...projectsOfA, project('a3')] })],
    ['fails', () => batchGet.mockRejectedValueOnce(new Error('down'))],
  ])('leaves the org it was switched to alone when the create lands late and the refresh %s', async (_, refresh) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    store.set(commitProjectsAtom, { orgId: 'org-a', projects: projectsOfA })
    let landCreate = () => {}
    projectsCreate.mockReturnValueOnce(new Promise(resolve => (landCreate = () => resolve({ project: project('a3') }))))
    refresh()
    const pending = store.set(createProjectAtom, 'a3')

    store.set(selectOrgAtom, orgB)
    store.set(commitProjectsAtom, { orgId: 'org-b', projects: projectsOfB })
    store.set(activeProjectAtom, projectsOfB[0])
    landCreate()
    expect(await pending).toBeNull()

    expect(store.get(projectsAtom)).toEqual(projectsOfB)
    expect(store.get(activeProjectAtom)).toBe(projectsOfB[0])
  })
})

describe('fetchOrgsAtom', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  // WorkspaceBootstrap runs on /magic-link, so the previous account can still be listing its orgs
  // when the sign-in there switches account and resets the workspace.
  it('drops a list that lands after the account changed', async () => {
    const store = createStore()
    store.set(jwtAtom, jwtFor('cust-1'))
    let settle!: (resp: ListResponse) => void
    orgsList.mockReturnValueOnce(
      new Promise(resolve => {
        settle = resolve
      }),
    )
    const pending = store.set(fetchOrgsAtom)

    store.set(jwtAtom, jwtFor('cust-2'))
    store.set(resetWorkspaceAtom)
    settle(create(ListResponseSchema, { orgs: [orgA], canCreateOrg: true }))
    await pending

    expect(store.get(orgsAtom)).toEqual([])
    expect(store.get(canCreateOrgAtom)).toBe(false)
  })

  it('drops a failure that lands after the account changed, leaving the new workspace standing', async () => {
    const store = createStore()
    store.set(jwtAtom, jwtFor('cust-1'))
    let fail!: (err: Error) => void
    orgsList.mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject
      }),
    )
    const pending = store.set(fetchOrgsAtom)

    store.set(jwtAtom, jwtFor('cust-2'))
    store.set(resetWorkspaceAtom)
    store.set(activeOrgAtom, orgB)
    fail(new Error('down'))
    await pending

    expect(store.get(activeOrgAtom)).toBe(orgB)
    expect(store.get(workspaceErrorAtom)).toBeNull()
  })
})

describe('refreshOrgsAtom', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('replaces the list on success', async () => {
    const store = createStore()
    store.set(orgsAtom, [orgA])
    orgsList.mockResolvedValueOnce({ orgs: [orgA, orgB] })

    await store.set(refreshOrgsAtom)

    expect(store.get(orgsAtom)).toEqual([orgA, orgB])
  })

  it('leaves a live workspace standing when the list call fails', async () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    store.set(projectsAtom, projectsOfA)
    store.set(activeProjectAtom, projectsOfA[0])
    store.set(orgsAtom, [orgA, orgB])
    orgsList.mockRejectedValueOnce(new Error('down'))

    await store.set(refreshOrgsAtom)

    // The sidebar switcher runs this on mount, so reaching for fetchOrgsAtom here (which answers
    // the bootstrap question and clears the workspace when it can't) would put every session one
    // flaky list call from the workspace-error screen. Nothing but the list may move.
    expect(store.get(activeOrgAtom)).toBe(orgA)
    expect(store.get(activeProjectAtom)).toBe(projectsOfA[0])
    expect(store.get(projectsAtom)).toEqual(projectsOfA)
    expect(store.get(workspaceErrorAtom)).toBeNull()
    expect(store.get(orgsAtom)).toEqual([orgA, orgB])
  })
})

describe('resetWorkspaceAtom', () => {
  it('forgets the lists that the account before had open, since the next can open the same project', () => {
    const store = createStore()
    store.set(lastAnswersAtom, { replays: { query: 'p1', rows: ['a visit'], nextToken: '', updated: new Date() } })
    store.set(resetWorkspaceAtom)
    expect(store.get(lastAnswersAtom)).toEqual({})
  })
})

describe('canCreateOrgAtom', () => {
  // A restricted account deep-linked to the organization settings would otherwise see the button
  // until the sidebar's list call lands.
  it('hides creating until the list says, and again after a reset', () => {
    const store = createStore()
    expect(store.get(canCreateOrgAtom)).toBe(false)

    store.set(canCreateOrgAtom, true)
    store.set(resetWorkspaceAtom)

    expect(store.get(canCreateOrgAtom)).toBe(false)
  })

  // The bootstrap's fetch is the only thing feeding the zero-org picker.
  it('is set by the bootstrap fetch', async () => {
    const store = createStore()
    store.set(canCreateOrgAtom, true)
    orgsList.mockResolvedValueOnce(create(ListResponseSchema, { orgs: [], canCreateOrg: false }))

    await store.set(fetchOrgsAtom)

    expect(store.get(canCreateOrgAtom)).toBe(false)
  })

  it('follows the server once it answers', async () => {
    const store = createStore()
    store.set(canCreateOrgAtom, true)
    orgsList.mockResolvedValueOnce(create(ListResponseSchema, { orgs: [orgA], canCreateOrg: false }))

    await store.set(refreshOrgsAtom)

    expect(store.get(canCreateOrgAtom)).toBe(false)
  })

  it('allows creating when the server sends no answer', async () => {
    const store = createStore()
    store.set(canCreateOrgAtom, false)
    orgsList.mockResolvedValueOnce(create(ListResponseSchema, { orgs: [orgA] }))

    await store.set(refreshOrgsAtom)

    expect(store.get(canCreateOrgAtom)).toBe(true)
  })
})

describe('createOrgAtom', () => {
  it("sends the browser's timezone with the create, then selects the new org", async () => {
    const store = createStore()
    const created = org('org-new')
    orgsCreate.mockResolvedValueOnce({ org: created })

    expect(await store.set(createOrgAtom, 'org-new')).toBe(created)

    expect(orgsCreate).toHaveBeenCalledWith({ displayName: 'org-new', reportingTimezone: 'Asia/Kolkata' })
    expect(store.get(orgsAtom)).toContain(created)
    expect(store.get(activeOrgAtom)).toBe(created)
  })
})

describe('renameOrgAtom', () => {
  it('renames the org in the list as well as the active one', async () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    store.set(orgsAtom, [orgA, orgB])
    orgsUpdateDisplayName.mockResolvedValueOnce({})

    await store.set(renameOrgAtom, { orgId: 'org-a', displayName: 'renamed' })

    // The sidebar switcher lists orgsAtom while its trigger reads activeOrgAtom. Update only the
    // active one and a rename shows the new name above the old one until the next refresh.
    expect(store.get(activeOrgAtom)?.displayName).toBe('renamed')
    expect(store.get(orgsAtom).map(org => org.displayName)).toEqual(['renamed', 'org-b'])
  })

  it('renames a listed org that is not the active one', async () => {
    const store = createStore()
    store.set(activeOrgAtom, orgA)
    store.set(orgsAtom, [orgA, orgB])
    orgsUpdateDisplayName.mockResolvedValueOnce({})

    await store.set(renameOrgAtom, { orgId: 'org-b', displayName: 'renamed' })

    expect(store.get(activeOrgAtom)).toBe(orgA)
    expect(store.get(orgsAtom).map(org => org.displayName)).toEqual(['org-a', 'renamed'])
  })
})

describe('lastProjectByOrgAtom', () => {
  it('reads storage on init, before anything mounts it', async () => {
    localStorage.setItem('pug:jwt', JSON.stringify(jwtFor('cust-1')))
    localStorage.setItem('pug:lastProjectByOrg', JSON.stringify({ customerId: 'cust-1', byOrg: { 'org-a': 'a2' } }))
    vi.resetModules()

    // Re-imported so the atom initializes against the seeded storage: getOnInit reads at atom
    // construction, which is module scope. A plain read here would see the already-built atom.
    // resetModules re-instantiates jwt.atoms alongside it, so the customer id is seeded the same way.
    const { lastProjectByOrgAtom: freshAtom } = await import('./workspace.atoms')

    // No mount, no effects: the value is there at the first synchronous read, which is the whole
    // point: the default pick runs before onMount would have gotten around to loading it. Both reads
    // have to be synchronous for this to pass; a lazy JWT would land an empty stamp here instead,
    // which no longer matches the stored one and reads as no visits.
    expect(createStore().get(freshAtom)).toEqual({ 'org-a': 'a2' })
  })

  it('does not hand a second account the first one’s project', async () => {
    // Fresh modules, or this inherits the generation the test above seeded: getOnInit bakes the
    // storage read into the atom at construction, so afterEach's localStorage.clear() cannot undo
    // it. Without this the assertions below are satisfied by that leftover value and keep passing
    // with the rememberLastProject calls deleted outright. Verified, not hypothetical.
    vi.resetModules()
    const { jwtAtom } = await import('@/auth/jwt.atoms')
    const { lastProjectByOrgAtom, rememberLastProjectAtom } = await import('./workspace.atoms')
    const store = createStore()

    // Two accounts on one browser, both members of org-a.
    store.set(jwtAtom, jwtFor('cust-1'))
    store.set(rememberLastProjectAtom, { orgId: 'org-a', projectId: 'a1' })
    store.set(jwtAtom, jwtFor('cust-2'))

    // Keyed by org alone this came back 'a1': the first account's project, restored for the second,
    // and then overwritten by the second's own next visit.
    expect(store.get(lastProjectByOrgAtom)).toEqual({})

    // Only one account's visits are kept, so recording cust-2's forgets cust-1's rather than filing
    // both. That is the trade the single slot makes: the collision is what has to go, not the
    // sign-back-in restore for an account that is rare on this browser to begin with.
    store.set(rememberLastProjectAtom, { orgId: 'org-a', projectId: 'a2' })
    expect(store.get(lastProjectByOrgAtom)).toEqual({ 'org-a': 'a2' })
    store.set(jwtAtom, jwtFor('cust-1'))
    expect(store.get(lastProjectByOrgAtom)).toEqual({})
  })

  it('ignores a value stored before visits carried a customer', async () => {
    localStorage.setItem('pug:jwt', JSON.stringify(jwtFor('cust-1')))
    localStorage.setItem('pug:lastProjectByOrg', JSON.stringify({ 'org-a': 'a2' }))
    vi.resetModules()

    const { lastProjectByOrgAtom: freshAtom, rememberLastProjectAtom } = await import('./workspace.atoms')
    const store = createStore()

    // The stored shape carries no customerId, so it can't match one. Reading it back as some
    // account's visits would hand every account the same stale pick.
    expect(store.get(freshAtom)).toEqual({})

    // And the first write replaces it outright rather than leaving it alongside: no second shape
    // under this key waiting for the next reader.
    store.set(rememberLastProjectAtom, { orgId: 'org-a', projectId: 'a1' })
    expect(JSON.parse(localStorage.getItem('pug:lastProjectByOrg') ?? '{}')).toEqual({
      customerId: 'cust-1',
      byOrg: { 'org-a': 'a1' },
    })
  })
})

describe('saveProjectThemeAtom', () => {
  const one = create(ProjectSchema, { id: 'p1', displayName: 'One', orgId: 'org-a' })
  const two = create(ProjectSchema, { id: 'p2', displayName: 'Two', orgId: 'org-a' })
  const inOne = () => {
    const store = createStore()
    store.set(projectsAtom, [one, two])
    store.set(activeProjectAtom, one)
    return store
  }

  beforeEach(() => vi.mocked(trackEvent).mockClear())
  afterEach(() => vi.unstubAllEnvs())

  // Only default_theme goes out: UpdateMeta is a partial update, and resending the name could overwrite
  // one an admin just changed elsewhere. Only it is kept, too: the answer's name can be older than a rename here.
  it('sends only default_theme, and keeps only that', async () => {
    const saved = { id: 'p1', displayName: 'One', orgId: 'org-a', defaultTheme: 'pug#dark' }
    projectsUpdateMeta.mockResolvedValue({ project: create(ProjectSchema, { ...saved, displayName: 'One, before' }) })
    const store = inOne()
    await store.set(saveProjectThemeAtom, 'pug#dark')
    expect(projectsUpdateMeta).toHaveBeenCalledWith({ defaultTheme: 'pug#dark' }, { headers: { 'x-project-id': 'p1' } })
    expect(store.get(activeProjectAtom)).toEqual(create(ProjectSchema, saved))
    expect(store.get(projectsAtom)).toEqual([create(ProjectSchema, saved), two])
    expect(trackEvent).toHaveBeenCalledWith('project_theme_set', { kind: 'builtin', pinned: true })
  })

  it('saves without the rules when they could not be loaded', async () => {
    vi.mocked(loadValidator).mockResolvedValueOnce(undefined)
    projectsUpdateMeta.mockResolvedValue({})
    await inOne().set(saveProjectThemeAtom, 'pug#dark')
    expect(projectsUpdateMeta).toHaveBeenCalledTimes(1)
  })

  it('reports a URL or a clear by kind, never the value', async () => {
    projectsUpdateMeta.mockResolvedValue({})
    const store = inOne()
    await store.set(saveProjectThemeAtom, 'https://cdn.example.com/linen/theme.json')
    expect(trackEvent).toHaveBeenLastCalledWith('project_theme_set', { kind: 'url', pinned: false })
    await store.set(saveProjectThemeAtom, '')
    expect(trackEvent).toHaveBeenLastCalledWith('project_theme_set', { kind: 'cleared', pinned: false })
    // '' clears only as a set field: omitted, the server leaves the default as it was.
    const sent = create(UpdateMetaRequestSchema, projectsUpdateMeta.mock.calls[1][0])
    expect(isFieldSet(sent, UpdateMetaRequestSchema.field.defaultTheme)).toBe(true)
  })

  it('reports an official default by slug and track, never the URL', async () => {
    projectsUpdateMeta.mockResolvedValue({})
    const store = inOne()
    await store.set(saveProjectThemeAtom, 'https://themes.pug.sh/clay/1/theme.json#dark')
    expect(trackEvent).toHaveBeenLastCalledWith('project_theme_set', {
      kind: 'official',
      pinned: true,
      theme: 'clay',
      track: 'major',
    })
  })

  it('reports a default by slug only while Pug’s repository is the default', async () => {
    vi.stubEnv('VITE_THEME_REPOSITORY', 'https://themes.acme.com')
    projectsUpdateMeta.mockResolvedValue({})
    const store = inOne()
    await store.set(saveProjectThemeAtom, 'https://themes.acme.com/brand/1/theme.json')
    expect(trackEvent).toHaveBeenLastCalledWith('project_theme_set', { kind: 'url', pinned: false })
    await store.set(saveProjectThemeAtom, 'https://themes.pug.sh/clay/1/theme.json')
    expect(trackEvent).toHaveBeenLastCalledWith('project_theme_set', { kind: 'url', pinned: false })
  })

  // A server without default_theme drops it and answers with the project unchanged.
  it('refuses a save the server didn’t store', async () => {
    projectsUpdateMeta.mockResolvedValue({ project: one })
    const store = inOne()
    const refused = await store.set(saveProjectThemeAtom, 'pug').catch(err => err)
    expect(rpcErrorMessage(refused, 'fallback')).toMatch(/can’t store a default theme/)
    expect(store.get(activeProjectAtom)).toBe(one)
  })

  // What the transport's own proto check throws for this: Code.Unknown, which rpcErrorMessage reads as "use
  // the caller's wording", so the page could only say the save failed. The reason has to survive.
  it('refuses a reference the server won’t store, saying why, without sending it', async () => {
    projectsUpdateMeta.mockRejectedValue(
      new ConnectError('default_theme: the host can’t be localhost or an IP address'),
    )
    const store = inOne()
    const refused = await store.set(saveProjectThemeAtom, 'https://localhost:8443/theme.json').catch(err => err)
    expect(rpcErrorMessage(refused, 'fallback')).toMatch(/localhost or an IP address/)
    expect(projectsUpdateMeta).not.toHaveBeenCalled()
    expect(store.get(activeProjectAtom)).toBe(one)
  })

  it('leaves a project switched to meanwhile as it is', async () => {
    let answer: (value: unknown) => void = () => {}
    projectsUpdateMeta.mockReturnValue(new Promise(resolve => (answer = resolve)))
    const store = inOne()
    const saving = store.set(saveProjectThemeAtom, 'pug')
    store.set(activeProjectAtom, two)
    answer({ project: create(ProjectSchema, { id: 'p1', displayName: 'One', orgId: 'org-a', defaultTheme: 'pug' }) })
    await saving
    expect(projectsUpdateMeta).toHaveBeenCalledWith({ defaultTheme: 'pug' }, { headers: { 'x-project-id': 'p1' } })
    expect(store.get(activeProjectAtom)).toBe(two)
    expect(store.get(projectsAtom)[0].defaultTheme).toBe('pug')
  })

  // A refusal changes nothing here, and reaches the caller to report.
  it('rethrows a refusal and changes nothing', async () => {
    projectsUpdateMeta.mockRejectedValue(new Error('refused'))
    const store = inOne()
    await expect(store.set(saveProjectThemeAtom, 'pug')).rejects.toThrow('refused')
    expect(store.get(activeProjectAtom)).toBe(one)
    expect(store.get(projectsAtom)).toEqual([one, two])
    expect(trackEvent).not.toHaveBeenCalled()
  })
})
