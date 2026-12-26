import { create } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { getSeriesColor, setSeriesPalette } from '@/lib/event-colors'
import { EventRow } from '@/pages/routegen/events/index.page'
import { JourneyView } from '@/pages/routegen/profiles/[profileId]/sessions/[sessionId]/journey'
import { storyOf } from '@/pages/routegen/profiles/[profileId]/sessions/[sessionId]/story'
import { ev, feed } from '@/pages/routegen/profiles/[profileId]/sessions/[sessionId]/test-events'
import { compileDataPalette } from '@/theme/data-palette'
import { PUG_CANVAS } from '@/theme/fit'
import TimelineEventItem from './timeline-event-item'
import { TooltipProvider } from './ui/tooltip'

// Its colour is more vivid than the fit allows as text on light, so the two shades differ.
const KIND = 'add_to_cart'
const palette = (bright?: number) => {
  const color = { l: 0.5, c: 0.1, h: 40, alpha: 1 }
  return compileDataPalette(
    {
      adapt: true,
      events: {},
      groups: {},
      categorical: [color, color, color],
      ...(bright && { bright: [color, color, color].map(c => ({ ...c, l: bright })) }),
    },
    'light',
    'standard',
    PUG_CANVAS.light,
  )
}
beforeEach(() => setSeriesPalette(palette(0.7)))
afterEach(() => setSeriesPalette(palette()))

const event = create(ActivityEventSchema, { kind: KIND, distinctId: 'user_42' })
const PLACES: [string, ReactNode][] = [
  ['the timeline', <TimelineEventItem key="timeline" event={event} timeLabel={null} place="profile" />],
  [
    'the event explorer',
    <table key="events">
      <tbody>
        <EventRow event={event} />
      </tbody>
    </table>,
  ],
  [
    "a session's journey",
    <JourneyView
      key="journey"
      rows={storyOf(feed(ev(0, 'page_view', { $url: 'https://pug.sh/' }), ev(1, KIND, { $url: 'https://pug.sh/' })))}
    />,
  ],
]

// The brighter colour is for shapes: at 12px on its own faint fill it's too pale to read.
it.each(PLACES)('writes an event’s name in the darker shade in %s', (_, place) => {
  render(place, { wrapper: TooltipProvider })
  const { dot, ink } = getSeriesColor(KIND)
  expect(ink).toBeTruthy()
  expect(ink).not.toBe(dot)
  const badge = screen.getAllByText(KIND).find(el => el.closest('[data-slot="badge"]'))
  expect(badge?.closest<HTMLElement>('[data-slot="badge"]')?.style.color).toBe(ink)
})
