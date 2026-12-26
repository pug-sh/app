import { fireEvent, render, screen } from '@testing-library/react'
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

it('sets a shortcut in from the option it belongs to', () => {
  const options = [
    { label: 'Metrics', value: 'metrics' },
    { label: 'Metrics of money', value: 'money', indented: true },
  ]
  const onChange = vi.fn()
  render(<OptionChip label="chart" options={options} value="metrics" onChange={onChange} />)
  fireEvent.click(screen.getByText('chart'))
  const shortcut = screen.getByRole('button', { name: 'Metrics of money' })
  expect(shortcut.classList.contains('pl-6')).toBe(true)
  expect(screen.getByRole('button', { name: 'Metrics' }).classList.contains('pl-6')).toBe(false)
  fireEvent.click(shortcut)
  expect(onChange).toHaveBeenCalledExactlyOnceWith('money')
})
