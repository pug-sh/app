import type { JsonObject } from '@bufbuild/protobuf'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { JourneyView } from './journey'
import { storyOf } from './story'
import { ev, feed, passive } from './test-events'

const show = (events: ActivityEvent[]) =>
  render(<JourneyView rows={storyOf(feed(...events))} />, { wrapper: TooltipProvider })
const view = (s: number, url: string, more: JsonObject = {}) => ev(s, 'page_view', { $url: url, ...more })
const on = (s: number, kind: string, url: string, custom: JsonObject = {}) => ev(s, kind, { $url: url }, custom)
const details = () => screen.getAllByRole('button', { name: 'Event details' })
// The same count, without a role query's cost over a thousand steps.
const peeks = () => document.querySelectorAll('[aria-label="Event details"]').length
// `count` chapters of 21 steps each, none of which fold.
const chapters = (origin: string, count: number, from = 0) =>
  Array.from({ length: count }, (_, i) => {
    const url = `${origin}/${from + i}`
    const s = (from + i) * 100
    return [view(s, url), ...Array.from({ length: 21 }, (_, k) => on(s + k + 1, `step_${k}`, url))]
  }).flat()

describe('JourneyView', () => {
  it("draws a chapter's page, and every drawing on the page's own ground", () => {
    const { container } = show([
      view(0, 'https://pug.sh/pricing', { $pageTitle: 'Pricing' }),
      on(2, 'scroll', 'https://pug.sh/pricing', { percent: 40 }),
    ])
    expect(screen.getByText('Pricing')).toBeTruthy()
    const grounds = [...container.querySelectorAll('div')].filter(
      div => div.style.getPropertyValue('--popover') === 'var(--background)',
    )
    expect(grounds).toHaveLength(2)
  })

  it('shows how many a folded step stands for', () => {
    show([view(0, 'https://pug.sh/'), ...[1, 3, 5].map(s => on(s, 'scroll', 'https://pug.sh/', { percent: s * 10 }))])
    expect(screen.getByText('×3')).toBeTruthy()
  })

  it('keeps the hover cards on every step', () => {
    show([
      view(0, 'https://pug.sh/'),
      on(1, 'scroll', 'https://pug.sh/', { percent: 10 }),
      on(2, 'click', 'https://pug.sh/', { x: 1, y: 1, text: 'Go' }),
    ])
    expect(details()).toHaveLength(2)
  })

  it('says how long a chapter lasted, how often it was viewed, and where the visit came from', () => {
    show([
      view(0, 'https://pug.sh/a', { $channel: 'Organic Search', $referrerDomain: 'google.com' }),
      view(4, 'https://pug.sh/a?x=1'),
      view(16, 'https://pug.sh/b'),
    ])
    for (const text of ['16s here', 'viewed 2 times', 'Organic Search', 'from google.com'])
      expect(screen.getByText(text)).toBeTruthy()
  })

  it('says Back on, and where a tab was opened in the background', () => {
    show([
      view(0, 'https://shop.io/results'),
      on(2, 'click', 'https://shop.io/results', { x: 1, y: 1, text: 'A' }),
      view(3, 'https://shop.io/a'),
      on(4, 'click', 'https://shop.io/results', { x: 1, y: 90, text: 'B' }),
      on(20, 'scroll', 'https://shop.io/a', { percent: 60 }),
      on(30, 'click', 'https://shop.io/results', { x: 1, y: 1, text: 'A' }),
    ])
    for (const text of ['Opened in a new tab', 'opened in a new tab at 0:03', 'Back on'])
      expect(screen.getByText(text)).toBeTruthy()
  })

  it('heads a change of site with its host', () => {
    show([view(0, 'https://pug.sh/'), view(5, 'https://docs.pug.sh/sdks', { $referrer: 'https://pug.sh/' })])
    expect(screen.getByText('docs.pug.sh')).toBeTruthy()
  })

  it('says how long the app was away', () => {
    const app = { $appName: 'Pug Market', $platform: 'android' }
    show([
      ev(0, 'screen_view', { ...app, $url: 'Home' }, { screen_name: 'Home' }),
      ev(30, 'app_close', app),
      ev(282, 'app_open', app),
      ev(290, 'search', { ...app, $url: 'Home' }),
    ])
    expect(screen.getByText('Away from the app for 4m 12s')).toBeTruthy()
  })

  it('shows 24 steps of a long chapter, and the rest on request', () => {
    show([
      view(0, 'https://pug.sh/'),
      ...Array.from({ length: 30 }, (_, i) =>
        on(i + 1, 'click', 'https://pug.sh/', { x: 1, y: i * 50, text: `Item ${i}` }),
      ),
    ])
    expect(details()).toHaveLength(24)
    fireEvent.click(screen.getByRole('button', { name: 'Show 6 more' }))
    expect(details()).toHaveLength(30)
  })

  it('draws a long session about a thousand steps at a time, and the rest on request', () => {
    show(chapters('https://pug.sh', 50))
    const first = peeks()
    expect(first).toBeGreaterThan(900)
    expect(first).toBeLessThanOrEqual(1000)
    fireEvent.click(screen.getByRole('button', { name: 'Show more steps' }))
    expect(peeks()).toBe(50 * 21)
    expect(screen.queryByRole('button', { name: 'Show more steps' })).toBeNull()
  }, 15_000)

  it('keeps a change of site with the chapter after it when a batch ends between them', () => {
    show([...chapters('https://pug.sh', 45), ...chapters('https://docs.pug.sh', 1, 45)])
    expect(screen.getByRole('button', { name: 'Show more steps' })).toBeTruthy()
    expect(screen.queryByText('docs.pug.sh')).toBeNull()
  }, 15_000)

  it('says when no page or screen was recorded', () => {
    show([ev(0, 'purchase')])
    expect(screen.getByText('No page or screen recorded')).toBeTruthy()
  })
})

describe('printing Journey', () => {
  const classesOf = (text: string) => screen.getByText(text).className.split(' ')
  const clicks = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      on(i + 1, 'click', 'https://pug.sh/', { x: 1, y: i * 50, text: `Item ${i}` }),
    )

  it('prints what a long chapter holds back as a line', () => {
    show([view(0, 'https://pug.sh/'), ...clicks(30)])
    expect(classesOf('6 more steps not shown')).toEqual(expect.arrayContaining(['hidden', 'print:block']))
    expect(screen.getByRole('button', { name: 'Show 6 more' }).className).toContain('print:hidden')
    fireEvent.click(screen.getByRole('button', { name: 'Show 6 more' }))
    expect(screen.queryByText('6 more steps not shown')).toBeNull()
  })

  it('says one held-back step in the singular', () => {
    show([view(0, 'https://pug.sh/'), ...clicks(25)])
    expect(screen.getByText('1 more step not shown')).toBeTruthy()
  })

  it("prints the batches it hasn't drawn as a line", () => {
    show(chapters('https://pug.sh', 50))
    expect(classesOf("The rest of this session isn't shown")).toEqual(expect.arrayContaining(['hidden', 'print:block']))
    expect(screen.getByRole('button', { name: 'Show more steps' }).closest('.print\\:hidden')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show more steps' }))
    expect(screen.queryByText("The rest of this session isn't shown")).toBeNull()
  }, 15_000)

  it('leaves the hover-card icons off the print', () => {
    show([view(0, 'https://pug.sh/'), on(1, 'click', 'https://pug.sh/', { x: 1, y: 1, text: 'Go' })])
    expect(details()[0].closest('.print\\:hidden')).toBeTruthy()
  })
})

describe('a passive event', () => {
  it('says so on its step, and between the pages', () => {
    show([
      passive(-90, 'app_update', { $appName: 'Pug Market' }),
      view(0, 'https://pug.sh/'),
      passive(3, 'payment_failed'),
      on(5, 'click', 'https://pug.sh/', { x: 1, y: 1, text: 'Go' }),
    ])
    expect(screen.getAllByText('passive')).toHaveLength(2)
    expect(screen.getByText('-1:30')).toBeTruthy()
    const step = screen.getByText('payment_failed').closest('.group') as HTMLElement
    expect(within(step).getByText('passive')).toBeTruthy()
  })

  // As their own, the one would head a page and the other a pause, and neither head has the word.
  it.each(['page_view', 'app_close'])('says so on a %s too', kind => {
    show([view(0, 'https://pug.sh/'), passive(3, kind, { $url: 'https://pug.sh/pricing' })])
    expect(screen.getByText('passive')).toBeTruthy()
  })

  it("doesn't count its mark in its card", () => {
    show([view(0, 'https://pug.sh/'), passive(3, 'tap', { $passive: 'true' })])
    // Its mark is all it holds, so there is no card to open.
    expect(screen.queryAllByRole('button', { name: 'Event details' })).toHaveLength(0)
  })
})
