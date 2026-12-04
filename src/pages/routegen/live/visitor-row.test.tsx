import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import VisitorRow from './visitor-row'

// A page view with what the web SDK sends about the page, so both of its cards have something to show.
const PAGE_VIEW = create(ActivityEventSchema, {
  kind: 'page_view',
  distinctId: 'user_42',
  autoProperties: {
    $url: 'https://pug.sh/pricing',
    $pathname: '/pricing',
    $hostname: 'pug.sh',
    $pageTitle: 'Pricing',
    $locale: 'en-US',
  },
})

// A pointer arriving from outside the row enters the element and every ancestor, and a tooltip listens for that on
// its own trigger: mouseenter doesn't bubble, so firing it on the innermost element alone would reach no trigger.
// It then moves there, because Base UI's open delay is a rest delay, counted from the last move over the trigger.
const hover = (element: HTMLElement) => {
  for (let node: HTMLElement | null = element; node && node !== document.body; node = node.parentElement) {
    fireEvent.mouseEnter(node)
  }
  fireEvent.mouseMove(element)
}

// A selected visitor, so its journey shows.
const renderRow = () => {
  const onClick = vi.fn()
  const onHover = vi.fn()
  render(
    <ul>
      <VisitorRow
        visitor={PAGE_VIEW}
        journey={[PAGE_VIEW]}
        selected
        highlighted={false}
        onClick={onClick}
        onHover={onHover}
      />
    </ul>,
    { wrapper: TooltipProvider },
  )
  return { onClick, onHover }
}

const icon = () => screen.getByRole('button', { name: 'Event details' })

describe("a Live visitor's recent activity", () => {
  it("opens a journey line's cards from its icon", async () => {
    renderRow()

    hover(icon())

    expect(await screen.findByText('Pricing', undefined, { timeout: 2000 })).toBeTruthy()
  })

  // A button can't hold another one.
  it("keeps the icon out of the visitor's button", () => {
    renderRow()

    expect(icon().parentElement?.closest('button')).toBeNull()
  })

  it('leaves the visitor selected when the icon is clicked', () => {
    const { onClick } = renderRow()

    fireEvent.click(icon())

    expect(onClick).not.toHaveBeenCalled()
  })

  // The map highlights the visitor under the pointer, so moving down into its journey must not let go of it.
  it('keeps the visitor highlighted while the pointer moves into its journey', () => {
    const { onHover } = renderRow()
    const line = screen.getByText('Recent activity').parentElement?.querySelector('li')
    if (!line) throw new Error('the selected visitor shows no journey')
    const button = screen.getByRole('button', { name: /user_42/ })

    fireEvent.mouseOut(button, { relatedTarget: line })
    fireEvent.mouseOver(line, { relatedTarget: button })

    expect(onHover).not.toHaveBeenCalledWith(null)
  })
})
