import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Router, Switch } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { EndpointSchema, EndpointState } from '@/api/genproto/dashboard/endpoints/v1/endpoints_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ApiKeyKind, ApiKeySchema, type Project, ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { COMPOSING } from '@/test/composing'
import { jwtFor } from '@/test/jwt'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { batchGet, createApiKey, deleteProject, listApiKeys, listEndpoints, updateMeta } = vi.hoisted(() => ({
  batchGet: vi.fn(),
  createApiKey: vi.fn(),
  deleteProject: vi.fn(),
  listApiKeys: vi.fn(),
  listEndpoints: vi.fn(),
  updateMeta: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    projectsRPCAtom: atom({ batchGet, createApiKey, delete: deleteProject, listApiKeys, updateMeta }),
    endpointsRPCAtom: atom({ list: listEndpoints }),
  }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const { trackEvent } = await import('@/analytics/pug')
const { WorkspaceBootstrap } = await import('@/App')
const { ProjectRedirect, ProjectSync } = await import('@/pages/router')
const { jwtAtom, refreshTokenAtom } = await import('@/auth/jwt.atoms')
const { activeOrgAtom, activeProjectAtom, bootstrapStatusAtom, projectsAtom } = await import('@/data/workspace.atoms')
const ProjectSettings = (await import('./index.page')).default

const orgAs = (role: OrgRole) => create(OrgSchema, { id: 'org-a', displayName: 'Org A', role })
const project = (id: string, displayName: string) => create(ProjectSchema, { id, displayName, orgId: 'org-a' })

const doomed = project('doomed', 'Doomed')
const kept = project('kept', 'Kept')
const spare = project('spare', 'Spare')

const CONFIRM_LABEL = 'Type the project name to confirm'
const deleteButton = () => screen.getByRole('button', { name: 'Delete project' }) as HTMLButtonElement

const mountPage = (role: OrgRole, open = doomed) => {
  const store = createStore()
  store.set(activeOrgAtom, orgAs(role))
  store.set(projectsAtom, [open, kept])
  store.set(activeProjectAtom, open)
  render(
    <Provider store={store}>
      <ProjectSettings />
    </Provider>,
  )
  return store
}

// Through the bootstrap and the real Switch: where a delete lands is decided by the default pick and
// ProjectRedirect racing off '/', and neither runs on a bare page.
const mountApp = ({ before, after }: { before: Project[]; after: Project[] }) => {
  batchGet.mockResolvedValueOnce({ projects: before }).mockResolvedValue({ projects: after })
  deleteProject.mockResolvedValue({})
  const store = createStore()
  store.set(refreshTokenAtom, 'refresh-token')
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(bootstrapStatusAtom, 'ready')
  store.set(activeOrgAtom, orgAs(OrgRole.ADMIN))
  const { hook, history, navigate } = memoryLocation({ path: `/p/${doomed.id}/settings/project`, record: true })
  render(
    <Provider store={store}>
      <Router hook={hook}>
        <WorkspaceBootstrap />
        <Switch>
          <Route path="/p/:projectId/settings/project">
            <ProjectSync>
              <ProjectSettings />
            </ProjectSync>
          </Route>
          <Route path="/p/:projectId/overview">
            <ProjectSync>
              <div>overview</div>
            </ProjectSync>
          </Route>
          <Route>
            <ProjectRedirect />
          </Route>
        </Switch>
      </Router>
    </Provider>,
  )
  return { store, history, navigateTo: navigate }
}

const confirmDelete = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Delete project' }))
  fireEvent.change(screen.getByLabelText(CONFIRM_LABEL), { target: { value: doomed.displayName } })
  fireEvent.click(deleteButton())
}

beforeEach(() => {
  vi.resetAllMocks()
  listApiKeys.mockResolvedValue({ apiKeys: [] })
  listEndpoints.mockResolvedValue({ endpoints: [], unlistedProxy: false })
})

describe('deleting a project', () => {
  it('is offered to admins', () => {
    mountPage(OrgRole.ADMIN)

    expect(deleteButton()).toBeTruthy()
  })

  it.each([
    ['members', OrgRole.MEMBER],
    ['viewers', OrgRole.VIEWER],
  ])('is not offered to %s', (_, role) => {
    mountPage(role)

    expect(screen.queryByRole('button', { name: 'Delete project' })).toBeNull()
  })

  it.each(COMPOSING)('goes on asking for the name after the Escape pressed while %s', (_, composing) => {
    mountPage(OrgRole.ADMIN)
    fireEvent.click(deleteButton())
    fireEvent.keyDown(screen.getByLabelText(CONFIRM_LABEL), { key: 'Escape', ...composing })
    expect(screen.getByLabelText(CONFIRM_LABEL)).toBeTruthy()
  })

  it("stays disabled until the typed name matches the project's exactly", () => {
    mountPage(OrgRole.ADMIN)
    fireEvent.click(deleteButton())
    const input = screen.getByLabelText(CONFIRM_LABEL)

    expect(deleteButton().disabled).toBe(true)
    for (const almost of ['Doom', 'doomed', 'Doomed ']) {
      fireEvent.change(input, { target: { value: almost } })
      expect(deleteButton().disabled).toBe(true)
    }

    fireEvent.submit(input.closest('form') as HTMLFormElement)
    expect(deleteProject).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: 'Doomed' } })
    expect(deleteButton().disabled).toBe(false)
  })

  it('lands on the first remaining project', async () => {
    const { store, history } = mountApp({ before: [doomed, kept, spare], after: [kept, spare] })

    await confirmDelete()

    await waitFor(() => expect(history).toEqual([`/p/${kept.id}/overview`]))
    expect(store.get(activeProjectAtom)?.id).toBe(kept.id)
    expect(screen.getByText('overview')).toBeTruthy()
    expect(deleteProject).toHaveBeenCalledWith({}, { headers: { 'x-project-id': doomed.id } })
  })

  it('says there are no projects when it was the last one', async () => {
    const { history } = mountApp({ before: [doomed], after: [] })

    await confirmDelete()

    await waitFor(() => expect(screen.getByText('No projects yet')).toBeTruthy())
    expect(history).toEqual(['/'])
  })

  it('treats a project already deleted elsewhere as deleted', async () => {
    const { history } = mountApp({ before: [doomed, kept, spare], after: [kept, spare] })
    deleteProject.mockRejectedValueOnce(new ConnectError('project not found or access denied', Code.Unauthenticated))

    await confirmDelete()

    await waitFor(() => expect(history).toEqual([`/p/${kept.id}/overview`]))
  })

  it('keeps the project and the form when the delete fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const toastError = vi.spyOn(toast, 'error').mockImplementation(() => '')
    const { store, history } = mountApp({ before: [doomed, kept, spare], after: [doomed, kept, spare] })
    deleteProject.mockRejectedValueOnce(new ConnectError('internal error', Code.Internal))

    await confirmDelete()

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Failed to delete project'))
    await waitFor(() => expect(deleteButton().disabled).toBe(false))
    expect((screen.getByLabelText(CONFIRM_LABEL) as HTMLInputElement).value).toBe(doomed.displayName)
    expect(history).toEqual([`/p/${doomed.id}/settings/project`])
    expect(store.get(activeProjectAtom)?.id).toBe(doomed.id)
  })

  it('leaves someone who switched project mid-delete where they went', async () => {
    const toastSuccess = vi.spyOn(toast, 'success').mockImplementation(() => '')
    const { store, history, navigateTo } = mountApp({ before: [doomed, kept, spare], after: [kept, spare] })
    let landDelete = () => {}
    deleteProject.mockReturnValueOnce(new Promise(resolve => (landDelete = () => resolve({}))))

    await confirmDelete()
    act(() => {
      store.set(activeProjectAtom, kept)
      navigateTo(`/p/${kept.id}/settings/project`)
    })
    await act(async () => landDelete())

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(`Deleted ${doomed.displayName}`))
    expect(history.at(-1)).toBe(`/p/${kept.id}/settings/project`)
    expect(store.get(activeProjectAtom)).toBe(kept)
    expect(store.get(projectsAtom)).toEqual([kept, spare])
    expect(batchGet).toHaveBeenCalledTimes(1)
  })
})

describe('the name', () => {
  // The switcher lists every project from a list of its own.
  it('changes in the switcher too', async () => {
    updateMeta.mockResolvedValue({ project: project(doomed.id, 'Renamed') })
    const store = mountPage(OrgRole.ADMIN)

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Renamed ' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))

    await waitFor(() => expect(store.get(activeProjectAtom)?.displayName).toBe('Renamed'))
    expect(store.get(projectsAtom).map(p => p.displayName)).toEqual(['Renamed', 'Kept'])
    expect(updateMeta).toHaveBeenCalledWith({ displayName: 'Renamed' }, { headers: { 'x-project-id': doomed.id } })
  })

  // A reset mid-save unlocks the field, and the save's own reset then drops what was typed since.
  it('drops a draft on Escape, but not one being saved', async () => {
    updateMeta.mockReturnValue(new Promise(() => {}))
    mountPage(OrgRole.ADMIN)
    const input = screen.getByLabelText('Name') as HTMLInputElement

    fireEvent.change(input, { target: { value: 'Draft' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input.value).toBe('Doomed')

    fireEvent.change(input, { target: { value: 'Renamed' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    await waitFor(() => expect(updateMeta).toHaveBeenCalled())
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input.value).toBe('Renamed')
    expect(input.readOnly).toBe(true)
  })

  // An input method has an Escape of its own, which only drops what it was composing.
  it.each(COMPOSING)('keeps a draft on the Escape pressed while %s', (_, composing) => {
    mountPage(OrgRole.ADMIN)
    const input = screen.getByLabelText('Name') as HTMLInputElement
    fireEvent.change(input, { target: { value: '草稿' } })
    fireEvent.keyDown(input, { key: 'Escape', ...composing })
    expect(input.value).toBe('草稿')
  })

  it('is read, not edited, by anyone but an admin', () => {
    mountPage(OrgRole.MEMBER)
    expect(screen.getByText('Doomed')).toBeTruthy()
    expect(screen.queryByLabelText('Name')).toBeNull()
  })
})

describe('the reporting timezone', () => {
  const onZone = { id: 'zoned', displayName: 'Zoned', orgId: 'org-a', reportingTimezone: 'Europe/Berlin' }

  // The server stores UTC as Etc/UTC, which the picker's list doesn't carry: it has to read as UTC.
  it.each([
    ['an admin', OrgRole.ADMIN],
    ['a viewer', OrgRole.VIEWER],
  ])('shows a project stored on Etc/UTC as UTC to %s', (_, role) => {
    mountPage(role, create(ProjectSchema, { ...onZone, reportingTimezone: 'Etc/UTC' }))
    expect(screen.queryByText('Etc/UTC')).toBeNull()
    expect(screen.getByText('UTC')).toBeTruthy()
  })

  const pick = async (zone: string) => {
    fireEvent.click(screen.getByLabelText('Reporting timezone'))
    fireEvent.click(await screen.findByRole('option', { name: zone }))
  }

  it('saves a zone as it is picked, and nothing else with it', async () => {
    updateMeta.mockResolvedValue({ project: create(ProjectSchema, { ...onZone, reportingTimezone: 'Asia/Tokyo' }) })
    const store = mountPage(OrgRole.ADMIN, create(ProjectSchema, onZone))

    await pick('Asia/Tokyo')

    await waitFor(() => expect(store.get(activeProjectAtom)?.reportingTimezone).toBe('Asia/Tokyo'))
    expect(updateMeta).toHaveBeenCalledWith(
      { reportingTimezone: 'Asia/Tokyo' },
      { headers: { 'x-project-id': 'zoned' } },
    )
  })

  // Its own list can be older than the browser's.
  it('says which zone the server refused, and keeps the stored one', async () => {
    updateMeta.mockRejectedValue(new ConnectError('unknown zone', Code.InvalidArgument))
    mountPage(OrgRole.ADMIN, create(ProjectSchema, onZone))

    await pick('Asia/Tokyo')

    expect(await screen.findByText('The server refused Asia/Tokyo')).toBeTruthy()
    expect(screen.getByLabelText('Reporting timezone').textContent).toBe('Europe/Berlin')
  })

  // A browser with no list of zones takes free text.
  it('turns a malformed zone away before sending it', () => {
    vi.spyOn(Intl, 'supportedValuesOf').mockReturnValue([])
    mountPage(OrgRole.ADMIN, create(ProjectSchema, onZone))
    const input = screen.getByLabelText('Reporting timezone')

    fireEvent.change(input, { target: { value: 'America/New York' } })
    fireEvent.blur(input)
    expect(updateMeta).not.toHaveBeenCalled()
    expect(screen.getByText('Enter a timezone such as America/New_York')).toBeTruthy()

    fireEvent.change(input, { target: { value: 'Europe/Berlin' } })
    fireEvent.blur(input)
    expect(screen.queryByText('Enter a timezone such as America/New_York')).toBeNull()
  })

  // An input method takes the Enter that picks a word.
  it.each(COMPOSING)('goes on with a typed zone after the Enter pressed while %s', (_, composing) => {
    vi.spyOn(Intl, 'supportedValuesOf').mockReturnValue([])
    mountPage(OrgRole.ADMIN, create(ProjectSchema, onZone))
    const input = screen.getByLabelText('Reporting timezone')
    act(() => input.focus())

    fireEvent.keyDown(input, { key: 'Enter', ...composing })
    expect(document.activeElement).toBe(input)

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(document.activeElement).not.toBe(input)
  })

  // Each saves on its own, so the first save's answer can land last, still holding the other's old value.
  it('keeps a name and a zone saved at once, whichever answer lands last', async () => {
    const answers: ((resp: unknown) => void)[] = []
    updateMeta.mockImplementation(() => new Promise(resolve => answers.push(resolve)))
    const store = mountPage(OrgRole.ADMIN, create(ProjectSchema, onZone))

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    await waitFor(() => expect(answers).toHaveLength(1))
    await pick('Asia/Tokyo')
    await waitFor(() => expect(answers).toHaveLength(2))

    const renamed = { ...onZone, displayName: 'Renamed' }
    await act(async () =>
      answers[1]({ project: create(ProjectSchema, { ...renamed, reportingTimezone: 'Asia/Tokyo' }) }),
    )
    await act(async () => answers[0]({ project: create(ProjectSchema, renamed) }))

    const both = { displayName: 'Renamed', reportingTimezone: 'Asia/Tokyo' }
    expect(store.get(activeProjectAtom)).toMatchObject(both)
    expect(store.get(projectsAtom)[0]).toMatchObject(both)
  })
})

it("puts a public key into the site's code as soon as it is made", async () => {
  const made = create(ApiKeySchema, { id: 'k1', kind: ApiKeyKind.PUBLIC, key: 'pub_1' })
  const ready = create(EndpointSchema, { id: 'e1', address: 'www.example.com/data', state: EndpointState.READY })
  listEndpoints.mockResolvedValue({ endpoints: [ready], unlistedProxy: false })
  createApiKey.mockResolvedValue({ apiKey: made, key: 'pub_1' })
  mountPage(OrgRole.ADMIN)
  await waitFor(() => expect(document.querySelector('pre')?.textContent).toContain("apiKey: 'YOUR_PUBLIC_KEY'"))

  listApiKeys.mockResolvedValue({ apiKeys: [made] })
  fireEvent.click(screen.getByRole('button', { name: 'New key' }))
  fireEvent.click(screen.getByRole('button', { name: 'Create key' }))
  await waitFor(() => expect(document.querySelector('pre')?.textContent).toContain("apiKey: 'pub_1'"))
})

describe('in another language', () => {
  const createTime = timestampFromDate(new Date())
  const publicKey = { id: 'k1', kind: ApiKeyKind.PUBLIC, key: 'pub_1', displayName: 'Web', createTime }
  const privateKey = { id: 'k2', kind: ApiKeyKind.PRIVATE, masked: 'prv_...3f9c', createTime }

  const mountTranslated = async () => {
    speakTestLanguage()
    listApiKeys.mockResolvedValue({ apiKeys: [create(ApiKeySchema, publicKey), create(ApiKeySchema, privateKey)] })
    createApiKey.mockResolvedValue({ apiKey: create(ApiKeySchema, privateKey), key: 'prv_secret' })
    mountPage(OrgRole.ADMIN, create(ProjectSchema, { id: 'doomed', displayName: 'Doomed', orgId: 'org-a' }))
    await screen.findByText('pub_1')
  }

  const createPrivateKey = async () => {
    fireEvent.click(screen.getByRole('button', { name: wide('New key') }))
    fireEvent.click(screen.getByRole('combobox'))
    // Base UI commits a mouse pick only when the press started on the item.
    const option = await screen.findByRole('option', { name: new RegExp(wide('Private')) })
    const listed = unmarkedTexts()
    fireEvent.pointerDown(option)
    fireEvent.click(option)
    fireEvent.click(screen.getByRole('button', { name: wide('Create key') }))
    await screen.findByText('prv_secret')
    return listed
  }

  it('marks its own text', async () => {
    await mountTranslated()
    fireEvent.click(screen.getByRole('button', { name: wide('Delete project') }))
    const whileCreating = await createPrivateKey()
    fireEvent.click(screen.getByLabelText(wide('Reporting timezone')))
    await screen.findByText(wide('All timezones'))

    // The values in its labels.
    const values = [': doomed', ': http://vitest.invalid', 'pub_1', 'Web']
    expect(whileCreating).toEqual(values)
    expect(unmarkedTexts()).toEqual(values)
  })

  it('keeps our own analytics in English', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await mountTranslated()

    fireEvent.click(screen.getByRole('button', { name: /doomed$/ }))
    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith('copied', { context: 'identifier:Project ID' }))

    await createPrivateKey()
    expect(trackEvent).toHaveBeenCalledWith('api_key_created', { apiKeyId: 'k2', scope: 'Private' })
  })
})
