import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DetailTooltip } from './detail-tooltip'

describe('DetailTooltip', () => {
  // The card is portaled out of <main> and its no-capture marker, and it shows customer data: a click on a value
  // inside it would hand that value's text to our own click capture.
  it('keeps its card out of click capture', async () => {
    render(
      <main data-pug-no-capture>
        <DetailTooltip detail={<span>ada@example.com</span>} delay={0}>
          Ada
        </DetailTooltip>
      </main>,
    )

    fireEvent.mouseEnter(screen.getByText('Ada'))

    const value = await screen.findByText('ada@example.com')
    expect(value.closest('main')).toBeNull()
    expect(value.closest('[data-pug-no-capture]')).not.toBeNull()
  })
})
