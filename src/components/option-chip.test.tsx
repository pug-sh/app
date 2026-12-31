import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { OptionChip } from './option-chip'

it('keeps room for its widest option, a Chinese one too', () => {
  const options = [
    { label: '今天', value: 1 },
    { label: '最近24小时', value: 2 },
  ]
  render(<OptionChip label="默认时间范围" options={options} value={1} onChange={() => {}} stableWidth />)
  expect(screen.getByText('今天').style.minWidth).toBe('10ch')
})

it('has its options under their headings, and a hint in the words of an option', () => {
  const options = [
    { label: 'Total', value: 1, group: 'Events' },
    { label: 'Sum', value: 2, group: 'Of a property' },
    { label: 'Spread', value: 3, group: 'Of a property', hint: 'How far apart they are' },
  ]
  const onChange = vi.fn()
  render(<OptionChip label="measure" options={options} value={1} onChange={onChange} />)
  fireEvent.click(screen.getByRole('button', { name: 'measure Total' }))
  const under = (heading: string) =>
    within(screen.getByRole('group', { name: heading }))
      .getAllByRole('button')
      .map(({ textContent }) => textContent)
  expect(under('Events')).toEqual(['Total'])
  expect(under('Of a property')).toEqual(['Sum', 'SpreadHow far apart they are'])

  fireEvent.click(screen.getByText('How far apart they are'))
  expect(onChange).toHaveBeenCalledExactlyOnceWith(3)
})

it('has the reason against an option in the place of its hint, where a finger can read it', () => {
  const options = [
    { label: 'order_paid', value: 1, hint: 'Has no plan' },
    { label: 'refunded', value: 2, hint: 'Has no plan' },
  ]
  const onChange = vi.fn()
  const reason = (value: number) => (value === 2 ? 'Nothing comes after it' : null)
  render(
    <OptionChip
      label="step"
      options={options}
      value={1}
      onChange={onChange}
      isOptionDisabled={reason}
      reasonsInList
      translate="no"
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'step order_paid' }))
  const offered = within(screen.getByRole('dialog')).getAllByRole('button')
  expect(offered.map(({ textContent }) => textContent)).toEqual([
    'order_paidHas no plan',
    'refundedNothing comes after it',
  ])
  // The name is the customer's, the words under it are ours.
  expect(screen.getByText('refunded').closest('[translate="no"]')).toBeTruthy()
  expect(screen.getByText('Nothing comes after it').closest('[translate="no"]')).toBeNull()

  fireEvent.click(offered[1])
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.click(offered[0])
  expect(onChange).toHaveBeenCalledExactlyOnceWith(1)
})

it('has no group where its options have none', () => {
  const options = [
    { label: 'On', value: 1 },
    { label: 'Off', value: 2 },
  ]
  render(<OptionChip label="bots" options={options} value={1} onChange={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: 'bots On' }))
  expect(screen.getByRole('button', { name: 'Off' })).toBeTruthy()
  expect(screen.queryByRole('group')).toBeNull()
})
