import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type Annotation, AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NoteHoverCard } from './note-hover-card'

const YEAR = new Date().getUTCFullYear()
const note = (text: string, day: number, fields = {}) =>
  create(AnnotationSchema, {
    id: text,
    text,
    origin: Origin.PERSON,
    authorDisplayName: 'Ada',
    startTime: timestampFromDate(new Date(Date.UTC(YEAR, 4, day, 9))),
    ...fields,
  })

const openCard = async (notes: Annotation[]) => {
  render(
    <TooltipProvider>
      <NoteHoverCard notes={notes} timeZone="UTC" onOpenChange={() => {}}>
        <button type="button">chip</button>
      </NoteHoverCard>
    </TooltipProvider>,
  )
  fireEvent.mouseEnter(screen.getByText('chip'))
  const [first] = await screen.findAllByText(/UTC/)
  return first.closest('[data-slot="tooltip-content"]') as HTMLElement
}

describe('NoteHoverCard', () => {
  it("shows a note's title, time and author, and nothing to act on", async () => {
    const card = await openCard([note('**Launch** [v2](https://x.dev)\nOn every plan', 1)])

    expect(within(card).getByText('Launch v2')).toBeTruthy()
    expect(card.textContent).toContain('May 1, 09:00 UTC')
    expect(card.textContent).toContain('Ada')
    expect(card.textContent).not.toContain('On every plan')
    expect(card.querySelector('a, button, input, [tabindex]')).toBeNull()
  })

  it("draws the note's emoji, and any in its title", async () => {
    const [rocket, party] = [0x1f680, 0x1f389].map(codePoint => String.fromCodePoint(codePoint))
    const card = await openCard([note(`Launch ${party}`, 1, { emoji: rocket })])

    const drawn = [...card.querySelectorAll('img')].map(img => img.getAttribute('src'))
    expect(drawn).toEqual(['/twemoji/1f680.svg', '/twemoji/1f389.svg'])
    expect(card.textContent).not.toContain(party)
  })

  it('names the app that added a note', async () => {
    const card = await openCard([note('Launch', 1, { clientHost: 'assistant.example' })])

    expect(card.textContent).toMatch(/UTC . Ada via assistant\.example$/)
  })

  it('names pug for its own', async () => {
    const card = await openCard([note('Likely automated traffic', 1, { origin: Origin.BURST, authorDisplayName: '' })])

    expect(card.textContent).toMatch(/UTC . pug$/)
  })

  it.each([
    ['says what a burst says under its title', [], true],
    ['leaves that out of a stack', [note('Launch', 2)], false],
  ])('%s', async (_, others, says) => {
    const details = { case: 'burst', value: { newVisitorCount: 222n, pageViewCount: 230n } }
    const card = await openCard([note('Bots', 1, { origin: Origin.BURST, details }), ...others])

    expect(within(card).getByText('222 new visitors, likely automated')).toBeTruthy()
    expect(within(card).queryByText(/^All from one setup/) !== null).toBe(says)
  })

  it('names its category, when it has one', async () => {
    const card = await openCard([
      note('Launch', 1, { category: Category.RELEASE }),
      note('Sale', 2),
      // From a server with more of them than this app knows.
      note('Audit', 3, { category: 99 }),
    ])

    const [launch, sale, audit] = within(card).getAllByText(/UTC/)
    expect(launch.textContent).toMatch(/UTC . Ada . Release$/)
    expect(sale.textContent).toMatch(/UTC . Ada$/)
    expect(audit.textContent).toMatch(/UTC . Ada$/)
  })

  it('shows the top three of a stack, and counts the rest', async () => {
    const card = await openCard([1, 2, 3, 4, 5].map(day => note(`Note ${day}`, day)))

    expect(
      within(card)
        .getAllByText(/^Note/)
        .map(title => title.textContent),
    ).toEqual(['Note 1', 'Note 2', 'Note 3'])
    expect(within(card).getByText('and 2 more')).toBeTruthy()
  })

  // It is portaled out of <main>, which carries the app's own marker.
  it('keeps its text out of click capture', async () => {
    const card = await openCard([note('Launch', 1)])

    expect(card.closest('main')).toBeNull()
    expect(card.closest('[data-pug-no-capture]')).not.toBeNull()
  })
})
