import { clone, create, equals, isFieldSet } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { atom, type Getter } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { trackEvent, trackFeature } from '@/analytics/pug'
import { type ListResponse, ListResponseSchema, type Org, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { type Project, ProjectSchema, UpdateMetaRequestSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { orgsRPCAtom, projectsRPCAtom } from '@/api/rpc'
import { isDemoSessionAtom } from '@/auth/demo'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { lastAnswersAtom } from '@/hooks/use-last-answer'
import { browserTimezone } from '@/lib/timezone'
import { loadValidator } from '@/network/load-validator'
import { isUrlTarget, parseReference } from '@/theme/reference'
import { parsePugThemeFile } from '@/theme/repository'
import { forgetWorkspace, type RememberedWorkspace, recallWorkspace, rememberWorkspace } from './remembered'

// Synchronous initial read avoids a first-render flash.
export const LAST_ORG_ID_KEY = 'pug:lastOrgId'

const storedLastOrgId = (() => {
  try {
    const raw = localStorage.getItem(LAST_ORG_ID_KEY)
    return raw ? (JSON.parse(raw) as string) : ''
  } catch (err) {
    console.error('Failed to read stored lastOrgId:', err)
    return ''
  }
})()

export const lastOrgIdAtom = atomWithStorage(LAST_ORG_ID_KEY, storedLastOrgId)

// Orgs
export const orgsAtom = atom<Org[]>([])
export const workspaceErrorAtom = atom<string | null>(null)

// False until the org list answers. Only hides the button; the server refuses the create on its own.
export const canCreateOrgAtom = atom(false)
// A server that predates the field doesn't send it, which must read as allowed.
const canCreateOrg = (resp: ListResponse) =>
  !isFieldSet(resp, ListResponseSchema.field.canCreateOrg) || resp.canCreateOrg

// The orgs a sign-in just added the account to. Bootstrap opens the first and announces them; kept
// out of resetWorkspaceAtom so an account switch in the same tab doesn't drop them.
export const joinedOrgIdsAtom = atom<string[]>([])

// Restarts bootstrap even over a loaded workspace, or a sign-in landing on 'ready' never opens the org.
// The open org goes too, or its project is remembered under the joined one and it skips the picker.
export const openJoinedOrgsAtom = atom(null, (_get, set, orgIds: string[]) => {
  set(joinedOrgIdsAtom, orgIds)
  if (orgIds.length === 0) return
  set(activeOrgAtom, null)
  set(activeProjectAtom, null)
  set(projectsAtom, [])
  set(projectsOrgIdAtom, null)
  set(bootstrapStatusAtom, 'loading-org')
})

// Null when the list could not be loaded, so an account with no orgs isn't mistaken for a failure.
export const fetchOrgsAtom = atom(null, async (get, set) => {
  const customerId = get(customerIdAtom)
  const orgsRPC = get(orgsRPCAtom)
  const stale = () => get(customerIdAtom) !== customerId
  try {
    const resp = await orgsRPC.list({})
    if (stale()) return null
    set(orgsAtom, resp.orgs)
    set(canCreateOrgAtom, canCreateOrg(resp))
    set(workspaceErrorAtom, null)
    return resp.orgs
  } catch (err) {
    console.error('fetchOrgs failed:', err)
    if (stale()) return null
    set(orgsAtom, [])
    set(activeOrgAtom, null)
    set(projectsAtom, [])
    set(activeProjectAtom, null)
    set(projectsOrgIdAtom, null)
    set(workspaceErrorAtom, t`Failed to load your workspace. Please check your connection and try again.`)
    return null
  }
})

// For a session that already has a workspace, so a failure keeps the last list and answers null: fetchOrgsAtom's
// teardown is right for bootstrap, but would put every session one flaky list call from the error screen.
export const refreshOrgsAtom = atom(null, async (get, set) => {
  const orgsRPC = get(orgsRPCAtom)
  try {
    const resp = await orgsRPC.list({})
    set(orgsAtom, resp.orgs)
    set(canCreateOrgAtom, canCreateOrg(resp))
    return resp.orgs
  } catch (err) {
    console.error('refreshOrgs failed:', err)
    return null
  }
})

// Null when the org is gone, undefined when it couldn't be checked. The caller makes it active, so a
// cancelled load can't overwrite a newer one.
export const loadOrgAtom = atom(null, async (get, _set, orgId: string) => {
  if (!orgId) return null
  const orgsRPC = get(orgsRPCAtom)
  try {
    const resp = await orgsRPC.get({ orgId })
    return resp.org ?? null
  } catch (err) {
    console.error('loadOrg failed:', err)
    // Someone removed from the org is refused, not told it's missing.
    if (err instanceof ConnectError && (err.code === Code.NotFound || err.code === Code.PermissionDenied)) return null
    return undefined
  }
})

export const activeOrgAtom = atom<Org | null>(null)

export const selectOrgAtom = atom(null, (_get, set, org: Org) => {
  set(activeOrgAtom, org)
  set(lastOrgIdAtom, org.id)
  // Switching org invalidates the current project context (mirrors leaveOrgAtom).
  set(activeProjectAtom, null)
  set(projectsAtom, [])
  set(projectsOrgIdAtom, null)
})

export type BootstrapStatus = 'idle' | 'loading-org' | 'needs-selection' | 'ready' | 'error'

export const bootstrapStatusAtom = atom<BootstrapStatus>('idle')

// Projects
export const projectsAtom = atom<Project[]>([])

// Which org's project list is held, the server's or the last visit's, or null while there is neither. An empty
// `projectsAtom` can't answer that on its own: it means both "not fetched yet" and "this org has no
// projects", and only the first is worth waiting on. A failed fetch counts as loaded: see the catch
// in fetchProjectsAtom.
//
// Keyed by org rather than a loaded/loading boolean because switching org then invalidates it
// without anyone remembering to: the key simply stops matching. That covers switches, NOT teardowns
// that return to the same org: sign out and back in, and a boolean and a key are equally stale. So
// every path that clears `projectsAtom` clears this beside it. Module-private to keep that pairing
// enforceable here; null rather than '' so it can't collide with an Org's own proto-default id.
const projectsOrgIdAtom = atom<string | null>(null)

// The demo is the first project the server lists. Any other is the demo before it, which gets no more events, or one
// still being built. A visitor who knew the last one would otherwise stay on it.
const listProjects = async (get: Getter, orgId: string) => {
  const { projects } = await get(projectsRPCAtom).batchGet({ orgId })
  return get(isDemoSessionAtom) ? projects.slice(0, 1) : projects
}

export const fetchProjectsAtom = atom(null, async (get, set) => {
  const org = get(activeOrgAtom)
  if (!org) {
    set(projectsAtom, [])
    set(activeProjectAtom, null)
    set(projectsOrgIdAtom, null)
    return []
  }
  // Clear stale projects before the await so the previous org's projects
  // don't briefly leak through (e.g. when switching orgs from settings).
  set(projectsAtom, [])
  set(activeProjectAtom, null)
  set(projectsOrgIdAtom, null)
  // A response outlives the request that asked for it: switch org (or sign out) while batchGet is
  // in flight and it resolves into a workspace that has moved on. Committing then writes the wrong
  // org's list and keys it to the org now active, and projectsOrgIdAtom saying "this org's projects
  // have landed" is the one claim workspaceSettledAtom trusts. Drop the response instead: whatever
  // moved the org has already started the fetch that answers for it.
  const stale = () => get(activeOrgAtom)?.id !== org.id
  try {
    const projects = await listProjects(get, org.id)
    if (stale()) return []
    set(projectsAtom, projects)
    set(projectsOrgIdAtom, org.id)
    set(workspaceErrorAtom, null)
    return projects
  } catch (err) {
    console.error('fetchProjects failed:', err)
    if (stale()) return []
    set(projectsAtom, [])
    set(activeProjectAtom, null)
    // The list is as resolved as it will get: a failure is a settled answer, not a pending one.
    set(projectsOrgIdAtom, org.id)
    set(workspaceErrorAtom, t`Failed to load projects. Please check your connection and try again.`)
    return []
  }
})

// Returns the list rather than committing it: the org may not be active yet when it lands. Null on
// failure or past the deadline, which keeps a hung call from holding up 'ready'.
export const PREFETCH_DEADLINE_MS = 2000

export const prefetchProjectsAtom = atom(null, async (get, _set, orgId: string) => {
  const deadline = new Promise<null>(resolve => setTimeout(() => resolve(null), PREFETCH_DEADLINE_MS))
  try {
    return await Promise.race([listProjects(get, orgId), deadline])
  } catch (err) {
    console.error('prefetchProjects failed:', orgId, err)
    return null
  }
})

export const commitProjectsAtom = atom(
  null,
  (get, set, { orgId, projects }: { orgId: string; projects: Project[] }) => {
    if (get(activeOrgAtom)?.id !== orgId) return false
    set(projectsAtom, projects)
    set(projectsOrgIdAtom, orgId)
    set(workspaceErrorAtom, null)
    return true
  },
)

// The workspace the last visit ended in, unless the address names a project it doesn't hold. None in the demo: it may
// be the demo before this one, which would show until the server answers.
export const recallWorkspaceAtom = atom(null, (get, _set, routeProjectId: string | null) => {
  if (get(isDemoSessionAtom)) return null
  const remembered = recallWorkspace(get(customerIdAtom), get(lastOrgIdAtom))
  if (!routeProjectId) return remembered
  return remembered?.projects.some(project => project.id === routeProjectId) ? remembered : null
})

export const rememberWorkspaceAtom = atom(null, get => {
  const customerId = get(customerIdAtom)
  const org = get(activeOrgAtom)
  if (customerId && org && get(projectsLoadedAtom)) rememberWorkspace(customerId, { org, projects: get(projectsAtom) })
})

// Opens the remembered workspace, then asks for it as a restore does. An answer that lands on something newer than what
// was remembered is dropped, and an org or project that came back the same is left as it is: pages keyed on it would ask
// their questions again. Resolves to which of the two is gone, if either is.
export const openRememberedAtom = atom(null, async (get, set, { org, projects }: RememberedWorkspace) => {
  set(activeOrgAtom, org)
  set(commitProjectsAtom, { orgId: org.id, projects })
  set(bootstrapStatusAtom, 'ready')

  const list = () =>
    get(projectsRPCAtom)
      .batchGet({ orgId: org.id })
      .catch(err => {
        console.error('openRemembered failed:', err)
        return null
      })
  const listing = list()
  // Nothing else asks before a reload, so a call that fails is made once more.
  let currentOrg = await set(loadOrgAtom, org.id)
  if (currentOrg === undefined) currentOrg = await set(loadOrgAtom, org.id)
  if (get(activeOrgAtom) === org) {
    if (currentOrg === null) {
      set(closeOrgAtom)
      return 'org'
    }
    if (currentOrg && !equals(OrgSchema, currentOrg, org)) set(activeOrgAtom, currentOrg)
  }

  const listed = (await listing) ?? (await list())
  if (!listed || get(projectsAtom) !== projects) return null
  set(projectsAtom, listed.projects)
  const open = get(activeProjectAtom)
  if (!open) return null
  const current = listed.projects.find(project => project.id === open.id)
  // Null when it's gone, or '/' would lead back to it before another is picked.
  if (!current || !equals(ProjectSchema, current, open)) set(activeProjectAtom, current ?? null)
  return current ? null : 'project'
})

// The org of those given that has the project, and its list; null when all answered without it, undefined when one
// didn't answer. Lists each org since Get answers 401 for a project the account can't see, costing a token refresh.
export const findProjectOrgAtom = atom(null, (_get, set, { projectId, orgs }: { projectId: string; orgs: Org[] }) =>
  Promise.any(
    orgs.map(async org => {
      const projects = await set(prefetchProjectsAtom, org.id)
      if (projects?.some(project => project.id === projectId)) return { org, projects }
      // Rejected, so Promise.any settles on the first org that has it rather than the slowest.
      throw projects ? 'missing' : 'unchecked'
    }),
  ).catch((err: AggregateError) => (err.errors.includes('unchecked') ? undefined : null)),
)

// A linked project the last search found in none of the account's orgs, or couldn't rule out because one
// didn't answer in time. ProjectSync shows it rather than searching again.
export const missingProjectAtom = atom<{ projectId: string; unchecked: boolean } | null>(null)

export const activeProjectAtom = atom<Project | null>(null)

// Whether the active org's project list has landed. Read-only view of projectsOrgIdAtom, which stays
// module-private so its writes keep their pairing. The ambiguity it resolves ("no projects" vs "not
// fetched yet") is one rendering code needs too, or an org with none is indistinguishable from one
// still loading and gets a spinner that never ends.
export const projectsLoadedAtom = atom(get => {
  const org = get(activeOrgAtom)
  return !!org && get(projectsOrgIdAtom) === org.id
})

// True once the org and project have stopped resolving on their own: bootstrap has either finished
// picking them or reached a state where it never will.
//
// A load walks through several honest-but-incomplete states (no org, org, org + project) a render
// apart. Anything that *reports* workspace state rather than merely rendering it has to wait for the
// end of that walk, or it reports each step as though it were the answer: analytics, and ThemeApplier,
// which would otherwise paint each step's theme. Rendering code wants the intermediate states and
// should keep reading the individual atoms.
//
// Only trustworthy while WorkspaceBootstrap is mounted: 'idle' means "bootstrap hasn't started",
// which from here is indistinguishable from "no bootstrap is coming" (the shared-dashboard route
// mounts neither). App owns that distinction and passes it down.
//
// It also can't see ProjectSync adopting the URL's project, which happens after this reports
// settled. What keeps that honest is App's bootstrap declining to default-pick when the route names
// a project, and opening the project's org before 'ready' when that's another one, so there's only
// ever one pick. Remove either and this quietly under-reports again. The exception is a remembered
// workspace, settled before the server confirms it: when its org or project is gone, a second pick follows.
export const workspaceSettledAtom = atom(get => {
  const status = get(bootstrapStatusAtom)
  // The org picker counts as settled only while it's still waiting on the user: selectOrg sets the
  // org a render before the status reaches 'ready', and settling in that window spends a report on
  // traits that are a strict subset of the ones one render away.
  if (status === 'needs-selection') return !get(activeOrgAtom)
  if (status !== 'ready') return status === 'error'
  const org = get(activeOrgAtom)
  if (!org || get(projectsOrgIdAtom) !== org.id) return false
  // The list has landed; the pick follows a render later. An org with no projects has no pick coming.
  return get(projectsAtom).length === 0 || get(activeProjectAtom) !== null
})

// Last project visited per org (orgId to projectId) for the signed-in customer, restored when
// switching orgs and when a bare URL leaves the project unnamed.
//
// Stamped with the customer it belongs to because one browser outlives one account: under an org key
// alone, two accounts sharing an org share one entry, so the second lands on the first's project and
// then overwrites it. One slot rather than a slice per account: one customer per browser is the
// assumption, so a second account's visits are forgotten rather than kept forever in a roster
// nothing trims. The stamp retires the earlier unstamped shapes for free: they carry no customerId,
// so they can't match one and read as no visits, and the first write replaces them outright.
//
// getOnInit because the restore loses a race without it: atomWithStorage otherwise starts at the
// initial value and only reads storage in onMount, so an early reader sees {} and defaults to the
// first project, and once that default lands it *is* a valid pick, so the stored one never gets
// another chance. (lastOrgIdAtom above buys the same guarantee by hand, predating this option.)
// Not sufficient on its own: the customer id has to land synchronously too, which is why jwtAtom
// pre-reads localStorage at module scope rather than deferring to onMount (see jwt.atoms).
const lastProjectAtom = atomWithStorage<{ customerId: string; byOrg: Record<string, string> }>(
  'pug:lastProjectByOrg',
  { customerId: '', byOrg: {} },
  undefined,
  { getOnInit: true },
)

// The signed-in customer's visits, or none when the stored ones belong to someone else.
export const lastProjectByOrgAtom = atom<Record<string, string>>(get => {
  const customerId = get(customerIdAtom)
  if (!customerId) return {}
  const stored = get(lastProjectAtom)
  return stored.customerId === customerId ? stored.byOrg : {}
})

// The project to ask about at boot: the last one opened in the stored org, unless the address names another. One this
// account can't open is refused as Unauthenticated, which makes the transport refresh the session.
export const bootProjectId = (get: Getter, routeProjectId: string | null) => {
  const projectId = get(lastProjectByOrgAtom)[get(lastOrgIdAtom)]
  return routeProjectId && routeProjectId !== projectId ? undefined : projectId
}

// Record a visit against the signed-in customer: the stamp comes from the session, not the caller.
export const rememberLastProjectAtom = atom(
  null,
  (get, set, { orgId, projectId }: { orgId: string; projectId: string }) => {
    const customerId = get(customerIdAtom)
    if (!customerId) return
    const byOrg = get(lastProjectByOrgAtom)
    if (byOrg[orgId] === projectId) return
    set(lastProjectAtom, { customerId, byOrg: { ...byOrg, [orgId]: projectId } })
  },
)

// Null when the org changed before it landed, or the caller navigates to a project the active org doesn't have.
export const createProjectAtom = atom(null, async (get, set, displayName: string) => {
  const org = get(activeOrgAtom)
  if (!org) return null
  const projectsRPC = get(projectsRPCAtom)
  // Inherit the creator's browser zone (coerced to UTC server-side if malformed);
  // adjust per-project later in settings.
  const resp = await projectsRPC.create({ displayName, orgId: org.id, reportingTimezone: browserTimezone() })
  // Refresh the project list. If this fails, the project was still created server-side
  const refreshed = await projectsRPC.batchGet({ orgId: org.id }).catch(err => {
    console.error('Project created but list refresh failed:', err)
    return null
  })
  if (get(activeOrgAtom)?.id !== org.id) return null
  if (refreshed) set(projectsAtom, refreshed.projects)
  else if (resp.project) set(projectsAtom, [...get(projectsAtom), resp.project])
  if (resp.project) set(activeProjectAtom, resp.project)
  return resp.project ?? null
})

// True when it deleted the active project; the caller then goes to '/'.
export const deleteProjectAtom = atom(null, async (get, set, projectId: string) => {
  const org = get(activeOrgAtom)
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  if (!org) throw new Error('No organization selected')
  const projectsRPC = get(projectsRPCAtom)
  try {
    await projectsRPC.delete({}, { headers: { 'x-project-id': projectId } })
  } catch (err) {
    // A project that's already gone is refused at auth as Unauthenticated, never NotFound.
    const remaining = await projectsRPC.batchGet({ orgId: org.id }).catch(() => null)
    if (!remaining || remaining.projects.some(p => p.id === projectId)) throw err
  }
  trackFeature({ featureId: 'project.delete', featureName: 'Delete project' })

  if (get(activeOrgAtom)?.id !== org.id) return false
  set(
    projectsAtom,
    get(projectsAtom).filter(p => p.id !== projectId),
  )
  if (get(activeProjectAtom)?.id !== projectId) return false
  set(activeProjectAtom, null)
  return true
})

export const createOrgAtom = atom(null, async (get, set, displayName: string) => {
  const orgsRPC = get(orgsRPCAtom)
  const resp = await orgsRPC.create({ displayName, reportingTimezone: browserTimezone() })
  if (!resp.org) return null
  // Push to the list first so the new org is in `orgsAtom` before any
  // subscriber sees it as the active org.
  set(orgsAtom, [...get(orgsAtom), resp.org])
  set(selectOrgAtom, resp.org)
  return resp.org
})

// Owns the rename rather than leaving it to the page: the name lives in two places, and updating
// activeOrgAtom alone leaves the switcher listing the old one until the next refresh.
export const renameOrgAtom = atom(
  null,
  async (get, set, { orgId, displayName }: { orgId: string; displayName: string }) => {
    const orgsRPC = get(orgsRPCAtom)
    await orgsRPC.updateDisplayName({ orgId, displayName })
    const active = get(activeOrgAtom)
    if (active?.id === orgId) set(activeOrgAtom, { ...active, displayName })
    set(
      orgsAtom,
      get(orgsAtom).map(org => (org.id === orgId ? { ...org, displayName } : org)),
    )
  },
)

// Back to finding an org to open, for someone who is no longer in this one.
const closeOrgAtom = atom(null, (_get, set) => {
  forgetWorkspace()
  set(activeOrgAtom, null)
  set(lastOrgIdAtom, '')
  set(activeProjectAtom, null)
  set(projectsAtom, [])
  set(projectsOrgIdAtom, null)
  set(bootstrapStatusAtom, 'idle')
})

export const leaveOrgAtom = atom(null, async (get, set, orgId: string) => {
  const orgsRPC = get(orgsRPCAtom)
  await orgsRPC.leave({ orgId })
  set(
    orgsAtom,
    get(orgsAtom).filter(o => o.id !== orgId),
  )
  set(closeOrgAtom)
})

// Project-scoped header (auth is handled by interceptor)
export const projectHeaderAtom = atom(get => {
  const project = get(activeProjectAtom)
  if (!project) return undefined
  return { 'x-project-id': project.id }
})

// A project is held twice: the open one, and its row in the switcher. Only what a save changed is kept, never the whole
// project it answers with: when two overlap, the first one's answer can land last, holding the other's old value.
const keepProjectAtom = atom(null, (get, set, id: string, changes: Partial<Project>) => {
  const keep = (p: Project) => (p.id === id ? Object.assign(clone(ProjectSchema, p), changes) : p)
  const open = get(activeProjectAtom)
  if (open) set(activeProjectAtom, keep(open))
  set(projectsAtom, get(projectsAtom).map(keep))
})

// UpdateMeta leaves what isn't sent as it was. A '' timezone is sent, and means UTC.
export const updateProjectAtom = atom(
  null,
  async (get, set, changes: { displayName: string } | { reportingTimezone: string }) => {
    const project = get(activeProjectAtom)
    const headers = get(projectHeaderAtom)
    if (!project || !headers) return
    await get(projectsRPCAtom).updateMeta(changes, { headers })
    set(keepProjectAtom, project.id, changes)
  },
)

// Sets the active project's default theme ('' clears it). Only default_theme is sent: UpdateMeta is a
// partial update. A refusal is rethrown and changes nothing.
export const saveProjectThemeAtom = atom(null, async (get, set, reference: string) => {
  const project = get(activeProjectAtom)
  const headers = get(projectHeaderAtom)
  if (!project || !headers) return
  // Checked here first: the transport's own proto check throws Code.Unknown, which rpcErrorMessage swaps
  // for the caller's wording, and a reference's rules are the whole reason a save is refused.
  const validator = await loadValidator()
  const checked = validator?.validate(
    UpdateMetaRequestSchema,
    create(UpdateMetaRequestSchema, { defaultTheme: reference }),
  )
  if (checked?.kind === 'invalid') {
    const reason = checked.violations.map(v => v.message).join('; ')
    throw new ConnectError(`${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`, Code.InvalidArgument)
  }
  const resp = await get(projectsRPCAtom).updateMeta({ defaultTheme: reference }, { headers })
  // A server that predates default_theme drops the field and answers with the project unchanged.
  if (resp.project && resp.project.defaultTheme !== reference) {
    throw new ConnectError(t`This server can’t store a default theme yet.`, Code.FailedPrecondition)
  }
  set(keepProjectAtom, project.id, { defaultTheme: reference })
  const pinned = reference.includes('#')
  const official = parsePugThemeFile(parseReference(reference)?.target ?? '')
  if (official) {
    trackEvent('project_theme_set', { kind: 'official', pinned, theme: official.slug, track: official.track.kind })
    return
  }
  let kind = 'builtin'
  if (reference === '') kind = 'cleared'
  else if (isUrlTarget(reference)) kind = 'url'
  trackEvent('project_theme_set', { kind, pinned })
})

// The project's reporting zone, for rendering bucketed times as the server cut them. '' reads as UTC: older
// projects hold it, and so does one just set to UTC, until the next load.
export const activeProjectTimezoneAtom = atom(get => get(activeProjectAtom)?.reportingTimezone || 'UTC')

export const resetWorkspaceAtom = atom(null, (_, set) => {
  forgetWorkspace()
  set(orgsAtom, [])
  set(canCreateOrgAtom, false)
  set(activeOrgAtom, null)
  set(projectsAtom, [])
  set(activeProjectAtom, null)
  set(projectsOrgIdAtom, null)
  set(workspaceErrorAtom, null)
  set(missingProjectAtom, null)
  set(lastOrgIdAtom, '')
  set(lastAnswersAtom, {})
  set(bootstrapStatusAtom, 'idle')
})
