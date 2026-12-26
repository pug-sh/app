import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { OptionChip } from './option-chip'

it('keeps room for its widest option, a Chinese one too', () => {
  const options = [
    { label: '今天', value: 1 },
    { label: '最近24小时', value: 2 },
  ]
  render(<OptionChip label="默认时间范围" options={options} value={1} onChange={() => {}} stableWidth />)
  expect(screen.getByText('今天').style.minWidth).toBe('10ch')
})
