import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { ActivityEventSchema, GetEventExplorerResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { getEventExplorer, getFilterSchema } = vi.hoisted(() => ({
  getEventExplorer: vi.fn(),
  getFilterSchema: vi.fn(),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    activityRPCAtom: atom({ getEventExplorer }),
    insightsRPCAtom: atom({ getFilterSchema }),
    goalsRPCAtom: atom({ list: async () => ({ goals: [] }) }),
  }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

const EventExplorer = (await import('./index.page')).default

const events = [
  create(ActivityEventSchema, {
    eventId: 'e1',
    kind: 'page_view',
    distinctId: 'cookieless-Xk2v9QmT4rLw8bZp',
    sessionId: 'c0ffee00aa',
    occurTime: timestampFromDate(new Date()),
    autoProperties: { $browser: 'Chrome', $os: 'macOS', $city: 'Pune', $country: 'IN' },
    customProperties: { plan: 'pro' },
  }),
  create(ActivityEventSchema, { eventId: 'e2', kind: CRAWLER_REQUEST_EVENT, distinctId: 'crawler-x' }),
]
const count = 9n
const valueType = PropertyValueType.STRING
const schema = create(GetFilterSchemaResponseSchema, {
  events: [{ name: 'page_view', count }],
  autoPropertyKeys: [{ name: '$url', count, valueType }],
  customPropertyKeys: [{ name: 'plan', count, valueType }],
})

const mount = async () => {
  await act(async () => {
    render(<EventExplorer />, { wrapper: TooltipProvider })
  })
}
const press = (text: string) => fireEvent.click(screen.getByText(wide(text)))

beforeEach(() => {
  speakTestLanguage()
  window.history.replaceState(null, '', '/events')
  getEventExplorer
    .mockReset()
    .mockResolvedValue(create(GetEventExplorerResponseSchema, { events, nextPageToken: 'more' }))
  getFilterSchema.mockReset().mockResolvedValue(schema)
})

it('marks its own text', async () => {
  await mount()
  fireEvent.click(screen.getByText('page_view'))
  // A city.
  const values = ['Pune']
  expect(unmarkedTexts()).toEqual(values)

  // A sort by a property the default range is too wide for, and its reason.
  press('Filter')
  fireEvent.click(await screen.findByText('$url'))
  expect(screen.getByText(wide('Needs a time range of at most 14 days'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual(values)

  press('Last 30 days')
  expect(screen.getByText(wide('This year'))).toBeTruthy()
  // The calendar's words are its library's, which has them in other languages itself.
  const calendar = document.querySelector('[data-slot="calendar"]')?.outerHTML ?? ''
  expect(unmarkedTexts().filter(text => !calendar.includes(text))).toEqual(values)
})

it('marks what it says when it has no events, and when it can’t read the link', async () => {
  const warning = vi.spyOn(toast, 'warning')
  window.history.replaceState(null, '', '/events?pf=notjson')
  getEventExplorer.mockResolvedValue(create(GetEventExplorerResponseSchema, {}))
  await mount()
  expect(screen.getByText(wide('No events found'))).toBeTruthy()
  const lost = wide('Could not restore property filters from URL')
  expect(warning).toHaveBeenCalledWith(lost, { id: 'filter-parse-warning' })
  expect(unmarkedTexts()).toEqual([])
})
