import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import TimelineEventItem from './timeline-event-item'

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

// More custom properties than a card lists, so its card ends in "+2 more".
const MANY = create(ActivityEventSchema, {
  kind: 'checkout_custom',
  distinctId: 'user_42',
  customProperties: Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [`k${String(i).padStart(2, '0')}`, `v${i}`]),
  ),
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

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const renderItem = (event = PAGE_VIEW) =>
  render(<TimelineEventItem event={event} timeLabel={null} place="profile" />, { wrapper: TooltipProvider })

const icon = () => screen.getByRole('button', { name: 'Event details' })

describe("a timeline row's cards", () => {
  it('opens its cards from the icon at the end of the row, not from the badge', async () => {
    renderItem()

    hover(screen.getByText('page_view'))
    hover(screen.getByText('/pricing'))
    await sleep(800)
    expect(screen.queryByText('Pricing')).toBeNull()

    hover(icon())
    expect(await screen.findByText('Pricing', undefined, { timeout: 2000 })).toBeTruthy()
  })

  it('opens the row from "+N more"', async () => {
    renderItem(MANY)

    hover(icon())
    fireEvent.click(await screen.findByRole('button', { name: '+2 more' }, { timeout: 2000 }))

    expect(screen.getByRole('button', { name: 'Copy raw JSON' })).toBeTruthy()
  })

  it('leaves the row closed when its icon is clicked', () => {
    renderItem(MANY)

    fireEvent.click(icon())

    expect(screen.queryByRole('button', { name: 'Copy raw JSON' })).toBeNull()
  })

  it('shows no icon for an event with nothing to show', () => {
    renderItem(create(ActivityEventSchema, { kind: 'tap' }))

    expect(screen.queryByRole('button', { name: 'Event details' })).toBeNull()
  })
})

describe('a passive event', () => {
  const PUSH = create(ActivityEventSchema, {
    eventId: 'e1',
    kind: 'notification_received',
    distinctId: 'user_42',
    passive: true,
    autoProperties: { $passive: 'true', $locale: 'en-US' },
  })
  const openRow = () => fireEvent.click(screen.getByText('notification_received'))

  it('says so beside its name', () => {
    renderItem(PUSH)
    expect(screen.getByText('passive')).toBeTruthy()
  })

  it("isn't said of any other event", () => {
    renderItem()
    expect(screen.queryByText('passive')).toBeNull()
  })

  // The word says it, and nobody knows `$passive` who didn't send it.
  it("doesn't list its mark as well, except in the raw data", () => {
    renderItem(PUSH)
    openRow()
    expect(screen.getByText('$locale')).toBeTruthy()
    expect(screen.queryByText('$passive')).toBeNull()

    fireEvent.click(screen.getAllByRole('button')[0])
    fireEvent.click(document.querySelector('[data-slot="toggle"]') as HTMLElement)
    expect(document.querySelector('pre')?.textContent).toContain('"$passive": "true"')
  })

  it("doesn't count its mark in its card", async () => {
    const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`$extra${i}`, 'x']))
    renderItem(create(ActivityEventSchema, { ...PUSH, autoProperties: { $passive: 'true', ...ten } }))
    hover(icon())
    expect(await screen.findByText('Extra9', undefined, { timeout: 2000 })).toBeTruthy()
    expect(screen.queryByText('Passive')).toBeNull()
    expect(screen.queryByText(/^\+\d+ more$/)).toBeNull()
  })

  it('has nothing to open when its mark is all it holds', () => {
    renderItem(create(ActivityEventSchema, { ...PUSH, autoProperties: { $passive: 'true' } }))
    openRow()
    expect(screen.queryByRole('button', { name: 'Copy raw JSON' })).toBeNull()
  })

  // Whoever sent a standard event with `$passive: false` made it an active one, and its row has no word for that.
  it('lists the mark where it says the opposite', () => {
    renderItem(create(ActivityEventSchema, { ...PUSH, passive: false, autoProperties: { $passive: 'false' } }))
    openRow()
    expect(screen.getByText('$passive')).toBeTruthy()
  })
})

// happy-dom lays nothing out, so the text is said to end past the row.
it('cuts what an event is about where the row is short, rather than leave it out', () => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(0, 0, this.tagName === 'SPAN' && this.textContent === '/pricing' ? 300 : 100, 20)
  })
  renderItem()
  expect(screen.getByText('/pricing').closest('.invisible')).toBeNull()
})
