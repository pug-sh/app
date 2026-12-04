import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { type ActivityEvent, ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import VisitorRow from './visitor-row'

// A page view with what the web SDK sends about the page, so both of its cards have something to show.
const PAGE_VIEW = create(ActivityEventSchema, {
  eventId: 'e1',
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

// The same visitor's next event, which Live lists above the page view.
const NEXT_CLICK = create(ActivityEventSchema, {
  eventId: 'e2',
  kind: 'click',
  distinctId: 'user_42',
  customProperties: { text: 'Sign up' },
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

// A selected visitor, so its journey shows. Live lists a journey newest first, and the visitor is its newest event.
const renderRow = () => {
  const onClick = vi.fn()
  const onHover = vi.fn()
  const row = (journey: ActivityEvent[]) => (
    <ul>
      <VisitorRow
        visitor={journey[0]}
        journey={journey}
        selected
        highlighted={false}
        onClick={onClick}
        onHover={onHover}
      />
    </ul>
  )
  const { rerender } = render(row([PAGE_VIEW]), { wrapper: TooltipProvider })
  return { onClick, onHover, rerender: (journey: ActivityEvent[]) => rerender(row(journey)) }
}

const icon = () => screen.getByRole('button', { name: 'Event details' })

describe("a Live visitor's recent activity", () => {
  it("opens a journey line's cards from its icon", async () => {
    renderRow()

    hover(icon())

    expect(await screen.findByText('Pricing', undefined, { timeout: 2000 })).toBeTruthy()
  })

  // A button can't hold another one.
  // Live polls for events, and the visitor's next one lands at the top of its journey, above the line being read.
  it("keeps a line's card open when its visitor sends another event", async () => {
    const { rerender } = renderRow()
    hover(icon())
    expect(await screen.findByText('Pricing', undefined, { timeout: 2000 })).toBeTruthy()

    rerender([NEXT_CLICK, PAGE_VIEW])

    expect(screen.queryByText('Pricing')).not.toBeNull()
  })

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
