import { create } from '@bufbuild/protobuf'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { renderToString } from 'react-dom/server'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  InvitationStatus,
  OrgInvitationSchema,
  OrgMemberSchema,
  OrgRole,
  OrgSchema,
} from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { COMPOSING } from '@/test/composing'
import { tap } from '@/test/tap'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { inviteMember, listInvitations, listMembers, removeMember, resendInvite, updateMemberRole } = vi.hoisted(() => ({
  inviteMember: vi.fn(),
  listInvitations: vi.fn(),
  listMembers: vi.fn(),
  removeMember: vi.fn(),
  resendInvite: vi.fn(),
  updateMemberRole: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({ listMembers, listInvitations, inviteMember, removeMember, resendInvite, updateMemberRole }),
  }
})

const { activeOrgAtom } = await import('@/data/workspace.atoms')
const Members = (await import('./index.page')).default

const acme = (id: string) => create(OrgSchema, { id, displayName: 'Acme', role: OrgRole.ADMIN })
const page = (store = createStore()) => {
  store.set(activeOrgAtom, acme('org-a'))
  return (
    <Provider store={store}>
      <Members />
    </Provider>
  )
}
const renderMembers = () => render(page())

const invitation = (id: string, expiresAt: string) =>
  create(OrgInvitationSchema, {
    id,
    email: `${id}@acme.com`,
    expiresAt,
    orgId: 'org-a',
    role: OrgRole.MEMBER,
    status: InvitationStatus.PENDING,
  })

const member = (name: string) =>
  create(OrgMemberSchema, { customerId: name, displayName: name, email: `${name}@acme.com`, role: OrgRole.MEMBER })

const LAPSED = '2000-01-01T00:00:00Z'
const LIVE = '2099-01-01T00:00:00Z'

beforeEach(() => {
  listMembers.mockReset().mockResolvedValue({ members: [] })
  listInvitations.mockResolvedValue({ invitations: [] })
  inviteMember.mockReset().mockResolvedValue({})
  removeMember.mockReset().mockResolvedValue({})
})

// A reload here would take the list off the screen while it loads.
describe('the list', () => {
  // The first commit alone: an effect starts the request, and render() would have run it.
  it('is on its way, not empty, before the first answer', () => {
    expect(renderToString(page())).toContain('Loading members')
  })

  it('shows a new role at once, and the old one again when it is refused', async () => {
    vi.spyOn(toast, 'error').mockImplementation(() => '')
    let refuse = () => {}
    updateMemberRole.mockReturnValue(new Promise((_, reject) => (refuse = () => reject(new Error('down')))))
    listMembers.mockResolvedValue({ members: [member('ana')] })
    renderMembers()

    const role = await screen.findByRole('combobox')
    fireEvent.click(role)
    const admin = await screen.findByRole('option', { name: 'Admin' })
    fireEvent.pointerDown(admin)
    fireEvent.click(admin)
    await waitFor(() => expect(role.textContent).toContain('Admin'))

    refuse()
    await waitFor(() => expect(role.textContent).toContain('Member'))
  })

  describe('with a new role saved', () => {
    const saved = () => document.querySelector('.lucide-check.text-positive')
    const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms))
    const pickRole = async (name: string) => {
      await act(async () => void fireEvent.click(screen.getByRole('combobox')))
      const option = screen.getByRole('option', { name })
      fireEvent.pointerDown(option)
      await act(async () => void fireEvent.click(option))
    }

    beforeEach(() => {
      updateMemberRole.mockResolvedValue({})
      listMembers.mockResolvedValue({ members: [member('ana')] })
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('marks it for a moment, and the next one for as long', async () => {
      await act(async () => void renderMembers())
      await pickRole('Admin')
      expect(saved()).toBeTruthy()
      await wait(1000)
      await pickRole('Viewer')
      await wait(1499)
      expect(saved()).toBeTruthy()
      await wait(1)
      expect(saved()).toBeNull()
    })

    it('marks nobody in the list that is loaded next', async () => {
      const store = createStore()
      await act(async () => void render(page(store)))
      await pickRole('Admin')
      expect(saved()).toBeTruthy()
      await act(async () => store.set(activeOrgAtom, acme('org-b')))
      expect(listMembers).toHaveBeenCalledTimes(2)
      expect(screen.getByRole('combobox')).toBeTruthy()
      expect(saved()).toBeNull()
    })

    it('leaves no timer behind', async () => {
      await act(async () => void renderMembers())
      await pickRole('Admin')
      await wait(1000) // The select's own are over by then.
      expect(saved()).toBeTruthy()
      cleanup()
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it('takes a new invitation in place', async () => {
    listMembers.mockResolvedValue({ members: [member('ana')] })
    listInvitations.mockResolvedValue({ invitations: [invitation('older', LIVE)] })
    inviteMember.mockResolvedValue({ invitation: invitation('newer', LIVE) })
    renderMembers()

    fireEvent.click(await screen.findByRole('button', { name: 'Invite member' }))
    const input = screen.getByPlaceholderText('colleague@company.com')
    fireEvent.change(input, { target: { value: 'newer@acme.com' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await screen.findByText('newer@acme.com')
    const listed = screen.getAllByText(/er@acme.com$/).map(row => row.textContent)
    expect(listed).toEqual(['newer@acme.com', 'older@acme.com'])
    expect(listMembers).toHaveBeenCalledOnce()
  })

  it('reads the invitations again after an invite when they failed to load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(toast, 'error').mockImplementation(() => '')
    listMembers.mockResolvedValue({ members: [member('ana')] })
    listInvitations.mockRejectedValueOnce(new Error('down'))
    inviteMember.mockResolvedValue({ invitation: invitation('newer', LIVE) })
    renderMembers()

    fireEvent.click(await screen.findByRole('button', { name: 'Invite member' }))
    const input = screen.getByPlaceholderText('colleague@company.com')
    fireEvent.change(input, { target: { value: 'newer@acme.com' } })
    listInvitations.mockResolvedValue({ invitations: [invitation('newer', LIVE), invitation('older', LIVE)] })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByText('older@acme.com')).toBeTruthy()
    expect(screen.getAllByText('newer@acme.com')).toHaveLength(1)
    expect(listMembers).toHaveBeenCalledOnce()
  })

  it("keeps a member removed when another one's new role is refused after", async () => {
    vi.spyOn(toast, 'error').mockImplementation(() => '')
    let refuse = () => {}
    updateMemberRole.mockReturnValue(new Promise((_, reject) => (refuse = () => reject(new Error('down')))))
    listMembers.mockResolvedValue({ members: [member('ana'), member('bo')] })
    renderMembers()

    const [role] = await screen.findAllByRole('combobox')
    fireEvent.click(role)
    const admin = await screen.findByRole('option', { name: 'Admin' })
    fireEvent.pointerDown(admin)
    fireEvent.click(admin)
    await waitFor(() => expect(role.textContent).toContain('Admin'))

    const row = screen.getByText('bo@acme.com').closest('.group') as HTMLElement
    fireEvent.click(within(row).getAllByRole('button', { hidden: true }).at(-1) as HTMLElement)
    fireEvent.click(within(row).getByText('Remove?'))
    await waitFor(() => expect(screen.queryByText('bo@acme.com')).toBeNull())

    refuse()
    await waitFor(() => expect(role.textContent).toContain('Member'))
    expect(screen.queryByText('bo@acme.com')).toBeNull()
  })

  it('drops a removed member in place', async () => {
    listMembers.mockResolvedValue({ members: [member('ana'), member('bo')] })
    renderMembers()

    const row = (await screen.findByText('bo@acme.com')).closest('.group') as HTMLElement
    fireEvent.click(within(row).getAllByRole('button').at(-1) as HTMLElement)
    fireEvent.click(within(row).getByText('Remove?'))

    await waitFor(() => expect(screen.queryByText('bo@acme.com')).toBeNull())
    expect(screen.getByText('ana@acme.com')).toBeTruthy()
    expect(listMembers).toHaveBeenCalledOnce()
  })

  it.each([
    ['removes a member', 'ana@acme.com', 'Remove?'],
    ['revokes an invitation', 'new@acme.com', 'Revoke?'],
  ])('asks before it %s, until something else is tapped', async (_, email, question) => {
    listMembers.mockResolvedValue({ members: [member('ana')] })
    listInvitations.mockResolvedValue({ invitations: [invitation('new', LIVE)] })
    renderMembers()

    const row = (await screen.findByText(email)).closest('.group') as HTMLElement
    fireEvent.click(within(row).getAllByRole('button').at(-1) as HTMLElement)
    expect(within(row).getByText(question)).toBeTruthy()

    tap(screen.getByText(email))
    expect(within(row).queryByText(question)).toBeNull()
  })
})

describe('inviting a member', () => {
  // The transport's proto check refuses it too, but only as a bare "Failed to send invitation".
  it('says an address is invalid before sending it', async () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => '')
    renderMembers()

    fireEvent.click(await screen.findByRole('button', { name: 'Invite member' }))
    const input = screen.getByPlaceholderText('colleague@company.com')
    fireEvent.change(input, { target: { value: 'bob' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(error).toHaveBeenCalledWith('Enter a valid email address'))
    expect(inviteMember).not.toHaveBeenCalled()
  })

  it("sends an address the backend takes that zod's own check refused", async () => {
    renderMembers()

    fireEvent.click(await screen.findByRole('button', { name: 'Invite member' }))
    const input = screen.getByPlaceholderText('colleague@company.com')
    fireEvent.change(input, { target: { value: 'bo&co@acme.com' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() =>
      expect(inviteMember).toHaveBeenCalledWith({ orgId: 'org-a', email: 'bo&co@acme.com', role: OrgRole.MEMBER }),
    )
  })

  it('points an address whose invitation expired to resend instead', async () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => '')
    listInvitations.mockResolvedValue({ invitations: [invitation('old', LAPSED)] })
    renderMembers()

    expect(await screen.findByText('Expired')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Invite member' }))
    const input = screen.getByPlaceholderText('colleague@company.com')
    fireEvent.change(input, { target: { value: 'Old@acme.com' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() =>
      expect(error).toHaveBeenCalledWith('This address already has an invitation. Resend it from the list below.'),
    )
    expect(inviteMember).not.toHaveBeenCalled()
  })

  // An input method takes the Enter that picks a word, and the Escape that drops one.
  describe.each(COMPOSING)('with an address typed while %s', (_, composing) => {
    const typeAddress = async () => {
      renderMembers()
      fireEvent.click(await screen.findByRole('button', { name: 'Invite member' }))
      const input = screen.getByPlaceholderText<HTMLInputElement>('colleague@company.com')
      fireEvent.change(input, { target: { value: 'bo@acme.com' } })
      return input
    }

    it('sends it on the next Enter, not on this one', async () => {
      const input = await typeAddress()

      fireEvent.keyDown(input, { key: 'Enter', ...composing })
      expect(inviteMember).not.toHaveBeenCalled()

      await act(async () => fireEvent.keyDown(input, { key: 'Enter' }))
      expect(inviteMember).toHaveBeenCalledOnce()
    })

    it('keeps the address on Escape', async () => {
      const input = await typeAddress()

      fireEvent.keyDown(input, { key: 'Escape', ...composing })

      expect(input.isConnected).toBe(true)
      expect(input.value).toBe('bo@acme.com')
    })
  })
})

// The server keeps listing an invitation after its link lapses, still PENDING, and refuses it on accept.
describe('an invitation', () => {
  it('reads expired once its link has lapsed', async () => {
    listInvitations.mockResolvedValue({ invitations: [invitation('old', LAPSED), invitation('new', LIVE)] })
    renderMembers()

    const lapsed = (await screen.findByText('old@acme.com')).parentElement as HTMLElement
    expect(within(lapsed).getByText('Expired')).toBeTruthy()
    const live = screen.getByText('new@acme.com').parentElement as HTMLElement
    expect(within(live).getByText('Pending')).toBeTruthy()
  })

  it('reads pending again once a resend renews it', async () => {
    listInvitations.mockResolvedValue({ invitations: [invitation('old', LAPSED)] })
    resendInvite.mockResolvedValue({ invitation: invitation('old', LIVE) })
    renderMembers()

    expect(await screen.findByText('Expired')).toBeTruthy()
    fireEvent.click(screen.getByTitle('Resend invitation'))

    expect(await screen.findByText('Pending')).toBeTruthy()
    expect(screen.queryByText('Expired')).toBeNull()
  })
})

// They take the place of buttons that never print.
it('keeps what it asks before removing somebody off paper', async () => {
  listMembers.mockResolvedValue({ members: [{ ...member('ana'), joinedViaDomain: 'acme.com' }] })
  listInvitations.mockResolvedValue({ invitations: [invitation('new', LIVE)] })
  renderMembers()

  const row = (await screen.findByText('ana@acme.com')).closest('.group') as HTMLElement
  fireEvent.click(within(row).getAllByRole('button').at(-1) as HTMLElement)
  for (const asked of ['Remove?', /^While auto-join is on/]) {
    expect(screen.getByText(asked).closest('.print\\:hidden')).toBeTruthy()
  }

  fireEvent.click(screen.getByTitle('Revoke invitation'))
  expect(screen.getByText('Revoke?').closest('.print\\:hidden')).toBeTruthy()
})

it('marks its own text', async () => {
  speakTestLanguage()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const joined = { ...member('ana'), joinedViaDomain: 'acme.com' }
  listMembers.mockResolvedValue({ members: [joined] })
  listInvitations.mockResolvedValue({ invitations: [invitation('old', LAPSED), invitation('new', LIVE)] })
  const { unmount } = renderMembers()
  expect(unmarkedTexts()).toEqual(['Acme'])

  const row = (await screen.findByText('ana@acme.com')).closest('.group') as HTMLElement
  fireEvent.click(within(row).getAllByRole('button').at(-1) as HTMLElement)
  expect(within(row).getByText(wide('Remove?'))).toBeTruthy()
  fireEvent.click(screen.getAllByTitle(wide('Revoke invitation'))[0])
  expect(screen.getByText(wide('Revoke?'))).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: wide('Invite member') }))
  fireEvent.click(within(row).getByRole('combobox'))
  expect(await screen.findByRole('option', { name: wide('Admin') })).toBeTruthy()
  // The organization, in the page's description.
  expect(unmarkedTexts()).toEqual(['Acme'])
  unmount()

  listMembers.mockRejectedValue(new Error('down'))
  renderMembers()
  expect(await screen.findByText(wide('Failed to load members list'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual(['Acme'])
})
