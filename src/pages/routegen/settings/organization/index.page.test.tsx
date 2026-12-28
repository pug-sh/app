import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { COMPOSING } from '@/test/composing'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { orgsCreate, orgsLeave, orgsUpdateDisplayName, listDomains } = vi.hoisted(() => ({
  orgsCreate: vi.fn(),
  orgsLeave: vi.fn(),
  orgsUpdateDisplayName: vi.fn(),
  listDomains: vi.fn(),
}))

// The page reaches the RPC clients through workspace.atoms, which build them over the real
// transport at read time. Swap them for fakes so a submit that slips past validation is visible
// here as a call, rather than as a network attempt.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    projectsRPCAtom: atom({ batchGet: vi.fn() }),
    orgsRPCAtom: atom({
      list: vi.fn(),
      get: vi.fn(),
      create: orgsCreate,
      leave: orgsLeave,
      updateDisplayName: orgsUpdateDisplayName,
      listDomains,
      listSSOConnections: vi.fn(async () => ({ connections: [] })),
    }),
  }
})

const { activeOrgAtom, canCreateOrgAtom } = await import('@/data/workspace.atoms')
const Organization = (await import('./index.page')).default

// Only an admin gets the rename form; everyone else reads the name.
const mount = (role = OrgRole.ADMIN) => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'Acme', role }))
  store.set(canCreateOrgAtom, true)
  render(
    <Provider store={store}>
      <Organization />
    </Provider>,
  )
  return store
}

// Submitting the form rather than clicking a button: both forms here are single-input and commit on Enter.
const submit = (input: HTMLElement) => fireEvent.submit(input.closest('form') as HTMLFormElement)

beforeEach(() => {
  listDomains.mockResolvedValue({
    settings: { autoJoinRole: OrgRole.UNSPECIFIED, membersCanCreateOrgs: true },
    domains: [],
  })
})

describe('organization name validation', () => {
  it('rejects a rename to nothing but spaces, and says so', async () => {
    mount()

    const input = screen.getByLabelText('Name')
    fireEvent.change(input, { target: { value: '   ' } })
    submit(input)

    // min(1) alone accepts spaces, so this once stored a name that reads as blank in every list. The server
    // takes it, so only the field can say no.
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Organization name is required'))
    expect(orgsUpdateDisplayName).not.toHaveBeenCalled()
  })

  it('rejects creating an org named nothing but spaces, and says so', async () => {
    mount()

    fireEvent.click(screen.getByRole('button', { name: 'Create organization' }))
    const input = screen.getByLabelText('New organization name')
    fireEvent.change(input, { target: { value: '   ' } })
    submit(input)

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Organization name is required'))
    expect(orgsCreate).not.toHaveBeenCalled()
  })

  it('trims the padding off an otherwise valid name', async () => {
    mount()

    const input = screen.getByLabelText('Name')
    fireEvent.change(input, { target: { value: '  Acme Inc  ' } })
    submit(input)

    await waitFor(() => expect(orgsUpdateDisplayName).toHaveBeenCalledWith({ orgId: 'org-a', displayName: 'Acme Inc' }))
  })
})

it('offers Save only while the name differs from the stored one', async () => {
  mount()
  const input = screen.getByLabelText('Name')
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()

  fireEvent.change(input, { target: { value: 'Acme Inc' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }))

  expect(await screen.findByText('Saved')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
})

// An input method has an Escape of its own, which only drops what it was composing.
it.each(COMPOSING)('goes on naming a new organization after the Escape pressed while %s', (_, composing) => {
  mount()
  fireEvent.click(screen.getByRole('button', { name: 'Create organization' }))
  fireEvent.keyDown(screen.getByLabelText('New organization name'), { key: 'Escape', ...composing })
  expect(screen.getByLabelText('New organization name')).toBeTruthy()

  fireEvent.keyDown(screen.getByLabelText('New organization name'), { key: 'Escape' })
  expect(screen.queryByLabelText('New organization name')).toBeNull()
})

it('leaves domains and SSO to admins', async () => {
  mount(OrgRole.MEMBER)

  expect(screen.getByText('Acme')).toBeTruthy()
  expect(screen.queryByText('Domains')).toBeNull()
  expect(listDomains).not.toHaveBeenCalled()
})

it('leaves the organization only after a confirming click', async () => {
  const store = mount(OrgRole.MEMBER)

  fireEvent.click(screen.getByRole('button', { name: 'Leave organization' }))
  expect(orgsLeave).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Leave now?' }))
  await waitFor(() => expect(store.get(activeOrgAtom)).toBeNull())
  expect(orgsLeave).toHaveBeenCalledWith({ orgId: 'org-a' })
})

it('marks its own text', async () => {
  speakTestLanguage()
  mount()
  await screen.findByText(wide('Verify a domain first.'))
  fireEvent.click(screen.getByRole('button', { name: wide('Create organization') }))
  fireEvent.submit(screen.getByLabelText(wide('New organization name')).closest('form') as HTMLFormElement)
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button', { name: wide('Leave organization') }))

  // The ID in its label.
  expect(unmarkedTexts()).toEqual([': org-a'])
})
