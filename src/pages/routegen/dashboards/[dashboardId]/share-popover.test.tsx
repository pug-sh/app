import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { type Dashboard, DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { ShareChange } from '../dashboard.atoms'
import { ShareControl } from './share-popover'

const WITH_LINK = 'Anyone with the link can view this dashboard.'
const WITH_PASSWORD = 'Anyone with the link and the password can view this dashboard.'

// Takes each change as the server does, once it has `answered` and unless `refuse` says otherwise.
const open = async (
  share: { shareId?: string; hasSharePassword?: boolean },
  { refuse = false, answered = Promise.resolve() } = {},
) => {
  const onShare = vi.fn<(change: ShareChange) => Promise<boolean>>()
  const Page = () => {
    const [dashboard, setDashboard] = useState<Dashboard>(() => create(DashboardSchema, { id: 'd1', ...share }))
    onShare.mockImplementation(async ({ isPublic, sharePassword }) => {
      await answered
      if (refuse) return false
      setDashboard(before =>
        create(DashboardSchema, {
          id: 'd1',
          shareId: (isPublic ?? !!before.shareId) ? 's1' : '',
          hasSharePassword: sharePassword === undefined ? before.hasSharePassword : !!sharePassword,
        }),
      )
      return true
    })
    return <ShareControl dashboard={dashboard} onShare={onShare} />
  }
  render(<Page />)
  await act(async () => fireEvent.click(screen.getByRole('button')))
  return onShare
}

const press = async (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const flip = async () => act(async () => fireEvent.click(screen.getByRole('switch', { name: 'Public access' })))

it('offers a password only once there is a link', async () => {
  const onShare = await open({})
  expect(screen.queryByLabelText('Password (optional)')).toBeNull()

  await flip()
  expect(onShare.mock.lastCall).toEqual([{ isPublic: true }])
  expect(screen.getByLabelText('Password (optional)')).toBeTruthy()
  expect(screen.getByText(WITH_LINK)).toBeTruthy()
})

it("says that a formula's hidden lines go along", async () => {
  const WORDS = /^A formula here uses hidden lines\./
  const chart = (expression: string) => ({
    content: {
      case: 'insight' as const,
      value: {
        spec: {
          events: [{ event: { kind: 'visit' } }, { event: { kind: 'signup' }, hidden: true }],
          formulas: [{ expression }],
        },
      },
    },
  })
  const show = (expression: string) =>
    render(
      <ShareControl
        dashboard={create(DashboardSchema, { id: 'd1', shareId: 's1', tiles: [chart(expression)] })}
        onShare={vi.fn()}
      />,
    )
  const { unmount } = show('A * 2')
  await act(async () => fireEvent.click(screen.getByRole('button')))
  expect(screen.queryByText(WORDS)).toBeNull()
  unmount()

  show('A / B')
  await act(async () => fireEvent.click(screen.getByRole('button')))
  expect(screen.getByText(WORDS)).toBeTruthy()
})

it('sets a password, and says who can open the link then', async () => {
  const onShare = await open({ shareId: 's1' })
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  type('Password (optional)', 'open sesame')
  await press('Save')

  expect(onShare.mock.calls).toEqual([[{ sharePassword: 'open sesame' }]])
  expect(screen.getByText(WITH_PASSWORD)).toBeTruthy()
  expect(screen.queryByText(WITH_LINK)).toBeNull()
  expect(screen.queryByLabelText('Password (optional)')).toBeNull()
  expect(document.body.innerHTML).not.toContain('open sesame')
})

it('keeps what was typed when it could not be saved', async () => {
  await open({ shareId: 's1' }, { refuse: true })
  type('Password (optional)', 'open sesame')
  await press('Save')
  expect(screen.getByLabelText<HTMLInputElement>('Password (optional)').value).toBe('open sesame')
  expect(screen.getByText(WITH_LINK)).toBeTruthy()
})

const SHORT = 'Password must be at least 6 characters'
const LONG = 'This password is too long. Use a shorter one.'

// The server counts characters for the least, and bytes for the most: two for a Russian letter, three for a Chinese one.
it.each([
  ['5 letters', 'abcde', SHORT],
  ['5 emoji', '🐶'.repeat(5), SHORT],
  ['6 emoji', '🐶'.repeat(6), null],
  ['72 letters', 'a'.repeat(72), null],
  ['73 letters', 'a'.repeat(73), LONG],
  ['36 Russian letters', 'ж'.repeat(36), null],
  ['37 Russian letters', 'ж'.repeat(37), LONG],
  ['25 Chinese characters', '密'.repeat(25), LONG],
])('checks the length as the server does: %s', async (_, password, refusal) => {
  const onShare = await open({ shareId: 's1' })
  type('Password (optional)', password)
  await press('Save')
  expect(screen.queryByRole('alert')?.textContent ?? null).toBe(refusal)
  expect(onShare).toHaveBeenCalledTimes(refusal ? 0 : 1)
})

it('changes a password, or leaves it as it is', async () => {
  const onShare = await open({ shareId: 's1', hasSharePassword: true })
  expect(screen.getByText(WITH_PASSWORD)).toBeTruthy()

  await press('Change')
  expect(document.activeElement).toBe(screen.getByLabelText('New password'))
  type('New password', 'never mind')
  fireEvent.keyDown(screen.getByLabelText('New password'), { key: 'Escape' })
  expect(screen.queryByLabelText('New password')).toBeNull()
  // The box itself stays open.
  expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy()
  expect(onShare).not.toHaveBeenCalled()

  await press('Change')
  expect(screen.getByLabelText<HTMLInputElement>('New password').value).toBe('')
  type('New password', 'swordfish')
  await press('Save')
  expect(onShare.mock.calls).toEqual([[{ sharePassword: 'swordfish' }]])
  expect(screen.queryByLabelText('New password')).toBeNull()
  expect(screen.getByText(WITH_PASSWORD)).toBeTruthy()
})

it('takes a password away once asked again', async () => {
  const onShare = await open({ shareId: 's1', hasSharePassword: true })
  await press('Remove')
  expect(onShare).not.toHaveBeenCalled()
  await act(async () => fireEvent.click(screen.getByText('Share dashboard')))
  expect(screen.queryByRole('button', { name: 'Remove?' })).toBeNull()

  await press('Remove')
  await press('Remove?')
  expect(onShare.mock.calls).toEqual([[{ sharePassword: '' }]])
  expect(screen.getByLabelText('Password (optional)')).toBeTruthy()
  expect(screen.getByText(WITH_LINK)).toBeTruthy()
})

it('leaves the password out when the link is switched off', async () => {
  const onShare = await open({ shareId: 's1', hasSharePassword: true })
  await flip()
  expect(onShare.mock.calls).toEqual([[{ isPublic: false }]])
  await waitFor(() => expect(screen.queryByText(WITH_PASSWORD)).toBeNull())
})

const setNew = async () => {
  await press('Change')
  type('New password', 'swordfish')
  await press('Save')
}
const takeAway = async () => {
  await press('Remove')
  await press('Remove?')
}

// Of two changes at once, the older answer could come last and stay on the page.
it.each([
  ['the switch', 'Public access', flip, { isPublic: false }],
  ['a new password', 'Save', setNew, { sharePassword: 'swordfish' }],
  ['a password taken away', 'Remove?', takeAway, { sharePassword: '' }],
])('takes no other change before the answer to %s', async (_, pressed, change, sent) => {
  let answer = () => {}
  const answered = new Promise<void>(resolve => (answer = resolve))
  const onShare = await open({ shareId: 's1', hasSharePassword: true }, { answered })
  const takes = () =>
    [screen.getByRole('switch'), ...screen.queryAllByRole('button', { name: /^(Save|Change|Remove)/ })]
      .filter(control => !control.matches('[disabled], [aria-disabled="true"]'))
      .map(control => control.textContent || 'switch')
  const spins = () => document.querySelector('.animate-spin')?.closest('label, button')?.textContent

  await change()
  expect(takes()).toEqual([])
  expect(spins()).toBe(pressed)
  await flip()
  expect(onShare.mock.calls).toEqual([[sent]])

  await act(async () => answer())
  expect(takes()).toContain('switch')
  expect(spins()).toBeUndefined()
})

it.each([
  ['Share', {}],
  ['Public', { shareId: 's1' }],
  ['Password', { shareId: 's1', hasSharePassword: true }],
])('says "%s" on its button for %j', (label, share) => {
  render(<ShareControl dashboard={create(DashboardSchema, share)} onShare={vi.fn()} />)
  expect(screen.getByRole('button').textContent).toBe(label)
})

// A browser otherwise offers to save it over the person's own password for Pug.
it("gives the browser a name of the link's own to save the password under", async () => {
  await open({ shareId: '3f9ac27b-0c1d' })
  const field = screen.getByLabelText<HTMLInputElement>('Password (optional)')
  expect(field.autocomplete).toBe('new-password')
  expect(field.form?.querySelector<HTMLInputElement>('[autocomplete="username"]')?.value).toBe('3f9ac27b')
})
