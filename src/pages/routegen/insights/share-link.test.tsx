import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ComponentProps } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RollingRange } from '@/api/genproto/common/v1/rolling_range_pb'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightShareSchema } from '@/api/genproto/dashboard/insightshares/v1/insightshares_pb'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  TopKQuery_Dimension,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { speak } from '@/test/speak'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { rpc, tracked, project } = vi.hoisted(() => ({
  rpc: { create: vi.fn(), update: vi.fn(), list: vi.fn() },
  project: { zone: 'UTC' },
  tracked: vi.fn(),
}))
vi.mock('@/api/rpc', async () => ({ insightSharesRPCAtom: (await import('jotai')).atom(rpc) }))
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: tracked,
  trackEvent: tracked,
}))
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const { atom } = await import('jotai')
  return {
    ...(await importOriginal<typeof import('@/data/workspace.atoms')>()),
    activeProjectAtom: atom({ id: 'p1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom(() => project.zone),
  }
})

const { ShareLink } = await import('./share-link')

const HEADERS = { headers: { 'x-project-id': 'p1' } }
const URL_OF = (id: string) => `${window.location.origin}/shared/share-${id}`
const LAST_30_DAYS = { from: new Date(2026, 10, 30), to: new Date(2026, 11, 30, 9), label: 'Last 30 days' }
const spec = (init: MessageInitShape<typeof InsightQuerySpecSchema> = {}) =>
  create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, events: [{ event: { kind: 'signup' } }], ...init })

// Gets what a page writes, as a browser does: a promise at once, and its text once there is one.
let written: string[]
const write = vi.fn(async ([item]: { data: Record<string, Promise<Blob>> }[]) => {
  written.push(await (await item.data['text/plain']).text())
})

beforeEach(() => {
  written = []
  project.zone = 'UTC'
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(toast, 'error')
  vi.stubGlobal(
    'ClipboardItem',
    class {
      constructor(readonly data: Record<string, Promise<Blob>>) {}
    },
  )
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } })
  let count = 0
  const answer = (id: string) => ({ insightShare: create(InsightShareSchema, { id, shareId: `share-${id}` }) })
  rpc.create.mockReset().mockImplementation(async () => answer(`l${++count}`))
  rpc.update.mockReset().mockImplementation(async ({ id }) => answer(id))
})
afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'clipboard')
})

const open = (props: Partial<ComponentProps<typeof ShareLink>> = {}) => {
  const store = createStore()
  const box = (more: typeof props = {}) => (
    <Provider store={store}>
      <ShareLink
        title="New sign-ups"
        spec={spec()}
        viewMode="line"
        granularity={Granularity.DAY}
        range={LAST_30_DAYS}
        {...props}
        {...more}
      />
    </Provider>
  )
  const { rerender } = render(box())
  return { retitle: (title: string) => rerender(box({ title })) }
}
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))
const type = (password: string) =>
  fireEvent.change(screen.getByLabelText('Password (optional)'), { target: { value: password } })
const letChange = () => fireEvent.click(screen.getByRole('switch', { name: 'Let others change the dates' }))
const shownLink = () => screen.queryByLabelText<HTMLInputElement>('Link')?.value

it('makes a link to the chart as it stands and copies it, all in one press', async () => {
  let arrive = () => {}
  const answer = rpc.create.getMockImplementation()!
  rpc.create.mockImplementation(async (...asked) => {
    await new Promise<void>(resolve => (arrive = resolve))
    return answer(...asked)
  })
  open()
  expect(screen.getByText('Always the last 30 days')).toBeTruthy()
  expect(screen.getByText('Anyone with the link can see this chart.')).toBeTruthy()
  await press('Copy link')

  // Safari lets a page write only during the press, which is long over once the server has answered.
  expect(write).toHaveBeenCalledTimes(1)
  expect(written).toEqual([])
  await act(async () => arrive())
  expect(written).toEqual([URL_OF('l1')])
  expect(shownLink()).toBe(URL_OF('l1'))
  expect(screen.getByRole('button', { name: 'Link copied' })).toBeTruthy()
  expect(rpc.create).toHaveBeenCalledExactlyOnceWith(
    {
      displayName: 'New sign-ups',
      password: '',
      allowDateChanges: false,
      insight: { spec: spec() },
      viewMode: DashboardTileViewMode.LINE,
      visualization: undefined,
      granularity: Granularity.DAY,
      dates: { case: 'rollingRange', value: RollingRange.LAST_30_DAYS },
    },
    HEADERS,
  )
})

it('keeps dates that were picked by hand as they are', async () => {
  const picked = { from: new Date(2026, 11, 1), to: new Date(new Date(2026, 11, 29).getTime() - 1) }
  open({ range: picked })
  expect(screen.getByText('Dec 1 – Dec 28')).toBeTruthy()
  await press('Copy link')
  expect(rpc.create.mock.lastCall?.[0].dates).toEqual({
    case: 'timeRange',
    value: { from: timestampFromDate(picked.from), to: timestampFromDate(picked.to) },
  })
})

// The browser is in UTC here. The page and the list name the project's days.
it.each([
  [
    'days',
    '2026-12-01T00:00:00Z',
    '2026-12-28T23:59:59.999Z',
    'Dec 1 – Dec 28',
    '2026-11-30T18:30:00Z',
    '2026-12-28T18:29:59.999Z',
  ],
  [
    'hours',
    '2026-12-04T03:30:00Z',
    '2026-12-04T16:00:00Z',
    'Dec 4, 09:00 – 21:30',
    '2026-12-04T03:30:00Z',
    '2026-12-04T16:00:00Z',
  ],
])('takes %s that were picked for those of a project in another zone', async (_, from, to, named, sentFrom, sentTo) => {
  project.zone = 'Asia/Kolkata'
  open({ range: { from: new Date(from), to: new Date(to) } })
  expect(screen.getByText(named)).toBeTruthy()
  await press('Copy link')
  expect(rpc.create.mock.lastCall?.[0].dates.value).toEqual({
    from: timestampFromDate(new Date(sentFrom)),
    to: timestampFromDate(new Date(sentTo)),
  })
})

it('takes no second press while the first one is on its way, and keeps the focus', async () => {
  let arrive = () => {}
  const answer = rpc.create.getMockImplementation()!
  rpc.create.mockImplementation(async (...asked) => {
    await new Promise<void>(resolve => (arrive = resolve))
    return answer(...asked)
  })
  open()
  const button = screen.getByRole('button', { name: 'Copy link' })
  await act(async () => fireEvent.click(button))
  expect(button.getAttribute('aria-disabled')).toBe('true')
  // A browser takes the focus away from a button that is disabled for real.
  expect(button.matches(':disabled')).toBe(false)
  await act(async () => fireEvent.click(button))
  await act(async () => arrive())
  expect(rpc.create).toHaveBeenCalledTimes(1)
  expect(written).toEqual([URL_OF('l1')])
})

it('says what a password and other dates mean, and sends both', async () => {
  open()
  type('open sesame')
  letChange()
  expect(screen.getByText('Anyone with the link and the password can see this chart.')).toBeTruthy()
  expect(screen.getByText('They can then see this chart on any dates, back to your first day.')).toBeTruthy()
  await press('Copy link')
  expect(rpc.create.mock.lastCall?.[0]).toMatchObject({ password: 'open sesame', allowDateChanges: true })
})

it('says what is so after the browser has translated it, too', async () => {
  open()
  await press('Copy link')
  translatePage(document.body)
  type('open sesame')
  expect(screen.getByRole('button', { name: 'Save and copy link' })).toBeTruthy()
  expect(screen.getByText('Anyone with the link and the password can see this chart.')).toBeTruthy()
})

it('has no space between two sentences in Chinese', async () => {
  speak('zh')
  open()
  await press('复制链接')
  expect(screen.getByRole('link').closest('p')?.textContent).toMatch(/^\S+。\S+。$/)
})

it('asks for a longer password before it makes anything', async () => {
  open()
  type('abc')
  await press('Copy link')
  expect(screen.getByRole('alert').textContent).toBe('Password must be at least 6 characters')
  expect(rpc.create).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
})

describe('pressed again', () => {
  it('copies the same link', async () => {
    open()
    await press('Copy link')
    await press('Link copied')
    expect(written).toEqual([URL_OF('l1'), URL_OF('l1')])
    expect(rpc.create).toHaveBeenCalledTimes(1)
    expect(rpc.update).not.toHaveBeenCalled()
  })

  it.each([
    ['a password', () => type('open sesame'), { password: 'open sesame' }],
    ['other dates', letChange, { allowDateChanges: true }],
    ['a title', undefined, { displayName: 'Sign-ups' }],
  ])('changes the link by what is new: %s', async (_, change, sent) => {
    const { retitle } = open()
    await press('Copy link')
    if (change) change()
    else retitle('Sign-ups')
    await press('Save and copy link')
    expect(rpc.update.mock.calls).toEqual([[{ id: 'l1', ...sent }, HEADERS]])
    expect(rpc.create).toHaveBeenCalledTimes(1)
    expect(written).toEqual([URL_OF('l1'), URL_OF('l1')])
    expect(screen.getByRole('button', { name: 'Link copied' })).toBeTruthy()
  })

  it('takes a password away again', async () => {
    open()
    type('open sesame')
    await press('Copy link')
    type('')
    await press('Save and copy link')
    expect(rpc.update.mock.lastCall?.[0]).toEqual({ id: 'l1', password: '' })
  })

  it('makes another link when somebody has deleted this one', async () => {
    open()
    await press('Copy link')
    rpc.update.mockRejectedValueOnce(refusedBecause('INSIGHT_SHARE_NOT_FOUND', Code.NotFound))
    letChange()
    await press('Save and copy link')
    expect(toast.error).toHaveBeenLastCalledWith('This link was deleted.')
    expect(shownLink()).toBeUndefined()

    await press('Copy link')
    expect(written.at(-1)).toBe(URL_OF('l2'))
    expect(rpc.create.mock.lastCall?.[0].allowDateChanges).toBe(true)
  })
})

it.each([
  [
    'has too many links',
    refusedBecause('INSIGHT_SHARE_LIMIT_REACHED', Code.FailedPrecondition),
    'A project can have at most 100 links to charts. Delete one to add another.',
  ],
  [
    'is on an old server',
    new ConnectError('HTTP 404', Code.Unimplemented),
    "This server can't make links to charts yet.",
  ],
  ['has no answer', new ConnectError('HTTP 500', Code.Internal), "Couldn't save the link"],
])('says so when the project %s, once, and tries again on the next press', async (_, failure, words) => {
  rpc.create.mockRejectedValueOnce(failure)
  open()
  await press('Copy link')
  expect(vi.mocked(toast.error).mock.calls).toEqual([[words]])
  expect(shownLink()).toBeUndefined()

  await press('Copy link')
  expect(written).toEqual([URL_OF('l1')])
})

it('shows the link to copy by hand where the browser refuses to', async () => {
  write.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
  open()
  await press('Copy link')
  expect(vi.mocked(toast.error).mock.calls).toEqual([['Copy failed. Select and copy the text manually.']])
  expect(shownLink()).toBe(URL_OF('l1'))
  expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy()
})

it.each([
  ['one line', 'New\nsign-ups\u2028by day', 'New sign-ups by day'],
  ['150 characters', '🐶'.repeat(151), '🐶'.repeat(150)],
])('makes a title that the server takes: %s', async (_, title, sent) => {
  open({ title })
  await press('Copy link')
  expect(rpc.create.mock.lastCall?.[0].displayName).toBe(sent)
  // The title in the box above has not changed, and neither has the link.
  expect(screen.getByRole('button', { name: 'Link copied' })).toBeTruthy()
})

describe('says before the press why there can be no link', () => {
  const HIDDEN = { event: { kind: 'signup' }, hidden: true }
  const formula = (expression: string) => [{ expression }]
  const topUsers = { insightType: InsightType.TOP_K, events: [], topK: { dimension: TopKQuery_Dimension.USER } }

  it.each([
    ['people', { spec: spec(topUsers) }, "This chart lists people, so it can't have a link."],
    ['a view', { viewMode: 'treemap' as const }, "A link can't show this view yet."],
    ['a view, in the page’s words', { viewReason: 'Not this one.' }, 'Not this one.'],
    ['a broken formula', { spec: spec({ formulas: formula('A +') }) }, /^Fix the formula first\./],
    [
      'a formula with a hidden line',
      { spec: spec({ events: [{ event: { kind: 'visit' } }, HIDDEN], formulas: formula('A / B') }) },
      /^A formula here uses hidden lines/,
    ],
  ])('for %s', (_, props, words) => {
    open(props)
    expect(screen.getByText(words)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('but not for a hidden line that no formula uses', () => {
    open({ spec: spec({ events: [{ event: { kind: 'visit' } }, HIDDEN], formulas: formula('A * 2') }) })
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy()
  })
})

it('keeps the title, the password and the link out of our analytics and the console', async () => {
  open()
  type('open sesame')
  await press('Copy link')
  rpc.update.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
  type('swordfish')
  await press('Save and copy link')
  const said = JSON.stringify([tracked.mock.calls, vi.mocked(console.error).mock.calls.map(String)])
  expect(said).toContain('insights.share_link')
  for (const secret of ['New sign-ups', 'open sesame', 'swordfish', 'share-l1']) expect(said).not.toContain(secret)
})

it('marks its text', async () => {
  speakTestLanguage()
  open()
  fireEvent.click(screen.getByRole('switch'))
  await press(wide('Copy link'))
  expect(screen.getByText(wide('Always the last 30 days'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual([])
})
