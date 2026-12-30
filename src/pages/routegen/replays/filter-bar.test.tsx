import { render, screen } from '@testing-library/react'
import { it, vi } from 'vitest'
import { expectToGiveWay } from '@/test/long-name'
import { FilterBar } from './filter-bar'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({}) }
})

it.each([
  ['page', '/collections/winter-sale/products/a-very-warm-coat-for-small-pugs'],
  ['user', '9f8b6a1e-4c1d-4f0e-9a57-2f6f0d1c7be3-customer'],
])('cuts a long %s short, never the × that takes it away', (field, value) => {
  render(<FilterBar filters={{ [field]: value }} onChange={() => {}} />)
  expectToGiveWay(screen.getByText(value))
})
