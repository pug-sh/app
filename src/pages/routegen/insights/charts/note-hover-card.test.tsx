import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { type Annotation, AnnotationSchema, Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { siteReleaseNote } from '@/test/pug-notes'
import { NoteHoverCard } from './note-hover-card'

const note = (text: string, day: number, fields = {}) =>
  create(AnnotationSchema, {
    id: text,
    text,
    origin: Origin.PERSON,
    authorDisplayName: 'Ada',
    startTime: timestampFromDate(new Date(Date.UTC(2026, 4, day, 9))),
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

// A date of another year than now's would say which.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-05-20T12:00:00Z') }))
afterEach(() => void vi.useRealTimers())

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
    ['says what pug counted under its title', [], ['24']],
    ['leaves that out of a stack', [note('Launch', 2)], []],
  ])('%s', async (_, others, counted) => {
    const details = { case: 'pageLaunch', value: { path: '/pricing', visitorCount: 24n } }
    const text = 'New page /pricing drew 24 visitors.'
    const card = await openCard([note(text, 1, { origin: Origin.PAGE_LAUNCH, details }), ...others])

    expect(within(card).getByText('New page /pricing')).toBeTruthy()
    const labels = within(card).queryAllByText('Visitors')
    expect(labels.map(label => label.nextElementSibling?.textContent)).toEqual(counted)
  })

  it('keeps a page translator off the name of a site that has a new version', async () => {
    const card = await openCard([siteReleaseNote('app.example.com')])

    expect(card.textContent).toMatch(/^New version of app\.example\.com/)
    expect(card.querySelector('[translate="no"]')?.textContent).toBe('app.example.com')
  })

  it('has no link for a note that has some once opened', async () => {
    const details = { case: 'trafficSource', value: { referrerDomain: 'x.dev', visitorCount: 20n } }
    const card = await openCard([note('Source', 1, { origin: Origin.TRAFFIC_SOURCE, details })])

    expect(within(card).getByText('20 visitors from x.dev')).toBeTruthy()
    expect(card.querySelector('a, button')).toBeNull()
  })

  it('names its category, when it has one', async () => {
    const card = await openCard([
      note('Launch', 1, { category: Category.RELEASE }),
      note('Sale', 2),
      // From a server with more of them than this app knows.
      note('Audit', 3, { category: 99 }),
    ])

    const [launch, sale, audit] = within(card)
      .getAllByText(/UTC/)
      .map(when => when.parentElement)
    expect(launch?.textContent).toMatch(/UTC . Ada . Release$/)
    expect(sale?.textContent).toMatch(/UTC . Ada$/)
    expect(audit?.textContent).toMatch(/UTC . Ada$/)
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
