import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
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
      <NoteHoverCard notes={notes} pending={[]} timeZone="UTC" onOpenChange={() => {}}>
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

  it('names pug for its own', async () => {
    const card = await openCard([note('Likely automated traffic', 1, { origin: Origin.BURST, authorDisplayName: '' })])

    expect(card.textContent).toMatch(/UTC . pug$/)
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
