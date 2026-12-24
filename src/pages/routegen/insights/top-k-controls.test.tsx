import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { DEFAULT_TOP_K } from './top-k'
import { TopKControls } from './top-k-controls'

const open = (limit: number) => {
  render(<TopKControls topK={{ ...DEFAULT_TOP_K, limit }} onChange={() => {}} schema={null} schemaError={null} />)
  const chip = screen.getByRole('button', { name: /^limit/ })
  fireEvent.click(chip)
  return { chip, offered: screen.getAllByRole('button', { name: /^Top / }).map(({ textContent }) => textContent) }
}

// An agent can save a tile with any limit the server takes.
it("names a ranking's own limit, and offers it among the usual ones", () => {
  const { chip, offered } = open(8)
  expect(chip.textContent).toBe('limitTop 8')
  expect(offered).toEqual(['Top 5', 'Top 8', 'Top 10', 'Top 20', 'Top 50', 'Top 100'])
})

it('offers a usual limit once', () => {
  expect(open(20).offered).toEqual(['Top 5', 'Top 10', 'Top 20', 'Top 50', 'Top 100'])
})
