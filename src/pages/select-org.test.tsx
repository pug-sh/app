import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { describe, expect, it, vi } from 'vitest'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { orgsCreate } = vi.hoisted(() => ({ orgsCreate: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    projectsRPCAtom: atom({ batchGet: vi.fn() }),
    orgsRPCAtom: atom({ list: vi.fn(), get: vi.fn(), create: orgsCreate, leave: vi.fn() }),
  }
})

// The sign-out button this page renders pulls analytics in through auth.atoms; stub the ingest so
// no test reaches for the network.
vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const { canCreateOrgAtom, orgsAtom } = await import('@/data/workspace.atoms')
const SelectOrg = (await import('./select-org')).default

describe('org creation from the picker', () => {
  it('rejects a name of nothing but spaces, and says so', async () => {
    const store = createStore()
    store.set(orgsAtom, [create(OrgSchema, { id: 'org-a', displayName: 'Acme', role: OrgRole.ADMIN })])
    store.set(canCreateOrgAtom, true)
    render(
      <Provider store={store}>
        <SelectOrg />
      </Provider>,
    )

    fireEvent.click(screen.getByText('Create new organization'))
    const input = screen.getByPlaceholderText('Organization name')
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    // Same schema shape as the settings page's forms, and it has to stay that way: this is the other
    // door into createOrg, and it is the one a brand-new account walks through first.
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Required'))
    expect(orgsCreate).not.toHaveBeenCalled()
  })
})

// The page stands outside <main>, out of reach of its marker.
it("keeps the organizations' names out of click capture", () => {
  const store = createStore()
  store.set(orgsAtom, [create(OrgSchema, { id: 'org-a', displayName: 'Acme', role: OrgRole.ADMIN })])
  render(
    <Provider store={store}>
      <SelectOrg />
    </Provider>,
  )

  expect(screen.getByText('Acme').closest('[data-pug-no-capture]')).not.toBeNull()
})

describe('an account with no orgs', () => {
  const mount = (canCreate: boolean) => {
    const store = createStore()
    store.set(canCreateOrgAtom, canCreate)
    render(
      <Provider store={store}>
        <SelectOrg />
      </Provider>,
    )
  }

  it('is told to ask for an invite, not to pick', () => {
    mount(false)

    expect(screen.getByText("You're not in an org yet")).toBeTruthy()
    expect(screen.getByText('Ask an admin to invite you.')).toBeTruthy()
    expect(screen.queryByText('Create new organization')).toBeNull()
  })

  it('can still create one where its domain allows it', () => {
    mount(true)

    expect(screen.getByText('Create one, or ask an admin to invite you.')).toBeTruthy()
    expect(screen.getByText('Create new organization')).toBeTruthy()
  })
})

it('marks its own text', async () => {
  speakTestLanguage()
  const store = createStore()
  store.set(orgsAtom, [create(OrgSchema, { id: 'org-a', displayName: 'Acme', role: OrgRole.ADMIN })])
  store.set(canCreateOrgAtom, true)
  render(
    <Provider store={store}>
      <SelectOrg />
    </Provider>,
  )
  expect(unmarkedTexts()).toEqual([])

  fireEvent.click(screen.getByRole('button', { name: wide('Create new organization') }))
  fireEvent.click(screen.getByRole('button', { name: wide('Create') }))
  expect((await screen.findByRole('alert')).textContent).toBe(wide('Required'))
  expect(unmarkedTexts()).toEqual([])

  act(() => store.set(orgsAtom, []))
  expect(screen.getByText(wide("You're not in an org yet"))).toBeTruthy()
  expect(unmarkedTexts()).toEqual([])
})
