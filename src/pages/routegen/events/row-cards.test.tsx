import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RowCard } from './row-cards'

const CARD = {
  sections: [
    {
      title: 'Properties',
      rows: [
        ['amount', '49'],
        ['currency', 'USD'],
      ] as [string, string][],
    },
  ],
  hidden: 3,
}

// The row opens and closes on click, and a card's clicks reach it: React bubbles through the portal.
const renderInRow = () => {
  const toggleRow = vi.fn()
  const expand = vi.fn()
  render(
    // biome-ignore lint/a11y/noStaticElementInteractions: stands in for the event row's clickable <tr>
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above
    <div onClick={toggleRow}>
      <RowCard card={CARD} onExpand={expand} />
    </div>,
  )
  return { toggleRow, expand }
}

describe('RowCard', () => {
  it('opens the row from "+N more" without the click also toggling it', () => {
    const { toggleRow, expand } = renderInRow()

    fireEvent.click(screen.getByRole('button', { name: '+3 more' }))

    expect(expand).toHaveBeenCalledTimes(1)
    expect(toggleRow).not.toHaveBeenCalled()
  })

  it('leaves the row alone when the card itself is clicked', () => {
    const { toggleRow } = renderInRow()

    fireEvent.click(screen.getByText('USD'))

    expect(toggleRow).not.toHaveBeenCalled()
  })
})
