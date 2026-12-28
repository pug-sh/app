import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { type Idea, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { rpc } from '@/test/annotations-rpc'
import { CALL, have, mount, PRICING, suggest } from '@/test/goals'
import { trackFeature } from '@/test/goals-rpc'
import { at, haveIdeas, INVITED, idea, reaching, SHARES, test } from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { translatePage } from '@/test/page-translator'
import { sentence } from '@/test/sentence'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { loadIdeasAtom } from '../ideas/ideas.atoms'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { goalsRPC, insightsRPC } = await import('@/test/goals-rpc')
  const { ideasRPC } = await import('@/test/ideas-rpc')
  const { rpc } = await import('@/test/annotations-rpc')
  return {
    goalsRPCAtom: atom(goalsRPC),
    insightsRPCAtom: atom(insightsRPC),
    ideasRPCAtom: atom(ideasRPC),
    annotationsRPCAtom: atom(rpc),
  }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: (await import('@/test/goals-rpc')).trackFeature,
}))

const STOPPED = test(Verdict.STOPPED_HOLDING_UP, { comparison: SHARES })
const REACHING_CALL = reaching(CALL.event as EventFilter)
// An idea about what the goal Pricing counts.
const about = (init: Partial<Idea> = {}) => idea({ ...INVITED, event: PRICING.event, ...init })

const nameOf = (name: string) => screen.getByRole('button', { name })
const rowOf = (name: string) => within(nameOf(name).closest('tbody') as HTMLElement)
const press = (element: Element) => act(async () => fireEvent.click(element))
const said = () => screen.queryAllByText(sentence(/your idea about this/i)).map(each => each.textContent)

beforeEach(() => {
  vi.resetAllMocks()
  suggest()
  rpc.list.mockResolvedValue(create(ListResponseSchema, {}))
  window.history.replaceState(null, '', '/p/p1/goals')
  have(PRICING, CALL)
})

// And what that can't tell, as wherever a difference is said to be there.
it('says once it is open which ideas about it hold up, and what they found', async () => {
  haveIdeas(about(), about({ id: 'i2', outcome: REACHING_CALL }))
  await mount()
  expect(said()).toEqual([])

  await press(nameOf('Pricing'))
  expect(said()).toEqual([
    "Your idea about this holds up: people who did it came back more often, 34% against 27%. This can't tell whether it's what brought them back. They may have had another reason for both.",
    "Your idea about this holds up: people who did it reached Call us more often later that day, 34% against 27%. This can't tell whether it's what led them there. They may have had another reason for both.",
  ])
})

it('goes by the next test on a page that a browser has translated', async () => {
  haveIdeas(about())
  const store = await mount()
  await press(nameOf('Pricing'))
  translatePage(document.body)

  const comparison = { ...SHARES, reachedShare: 0.36 }
  haveIdeas(about({ test: test(Verdict.HOLDS_UP, { comparison, testTime: at('2026-09-21') }) }))
  await act(async () => store.set(loadIdeasAtom))
  expect(said()).toEqual([expect.stringMatching(/36% against 27%/)])
})

it('says without being opened that an idea about it stopped holding up', async () => {
  haveIdeas(about({ test: STOPPED }), about({ id: 'i2', outcome: REACHING_CALL, test: STOPPED }))
  await mount()
  expect(said()).toEqual([
    'Your idea about this stopped holding up: people who do it no longer come back more often.',
    'Your idea about this stopped holding up: people who do it no longer reach Call us more often later that day.',
  ])
  expect(rowOf('Pricing').getAllByRole('link', { name: 'Your idea' })).toHaveLength(2)

  await press(nameOf('Pricing'))
  expect(said()).toHaveLength(2)
})

it.each<[string, Verdict, string]>([
  ['cannot be told any more', Verdict.CANNOT_TELL, "Pug can't tell any more whether your idea about this holds up."],
  [
    'does not hold up the whole time any more',
    Verdict.NOT_THROUGHOUT,
    'Your idea about this no longer holds up the whole time.',
  ],
  [
    'is what almost everybody does now',
    Verdict.ALMOST_EVERYBODY,
    "Your idea about this can't be tested any more: almost everybody does it now, so too few others are left to compare with.",
  ],
])('says without being opened that an idea about it %s', async (_, verdict, says) => {
  haveIdeas(about({ test: test(verdict, { comparison: SHARES, heldUp: true }) }))
  await mount()
  expect(said()).toEqual([says])
})

it('leads to the idea, opened there, and leaves its own row as it was', async () => {
  haveIdeas(about({ test: STOPPED }))
  await mount()
  const link = screen.getByRole('link', { name: 'Your idea' })
  expect(link.getAttribute('href')).toBe('/p/p1/ideas?open=i1')

  await press(link)
  expect(nameOf('Pricing').getAttribute('aria-expanded')).toBe('false')
  expect(trackFeature.mock.calls).toEqual([[{ featureId: 'goals.see_idea', featureName: 'See goal idea' }]])
})

it.each<[string, Partial<Idea>]>([
  ['never held up', { test: test(Verdict.ONLY_KEEN, { comparison: SHARES }) }],
  ['never held up and cannot be told', { test: test(Verdict.CANNOT_TELL, { comparison: SHARES }) }],
  ['has a verdict from a newer server', { test: test(Verdict.UNSPECIFIED, { comparison: SHARES, heldUp: true }) }],
  ['has not been tested', { test: undefined }],
  ['is about something else', { event: { ...INVITED.event } as EventFilter }],
])('says nothing of an idea that %s', async (_, init) => {
  haveIdeas(about(init))
  await mount()
  await press(nameOf('Pricing'))
  expect(screen.getByRole('link', { name: 'See events' })).toBeTruthy()
  expect(said()).toEqual([])
})

it.each([
  ['this server has none', Code.Unimplemented],
  ['they cannot be read', Code.Unavailable],
])('shows the goals without ideas where %s', async (_, code) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  ideasRPC.list.mockRejectedValue(new ConnectError('down', code))
  await mount()
  await press(nameOf('Pricing'))
  expect(screen.getByRole('link', { name: 'See events' })).toBeTruthy()
  expect(said()).toEqual([])
  expect(screen.queryByText(/^Couldn't load/)).toBeNull()
})

it('marks its own text', async () => {
  speakTestLanguage()
  haveIdeas(about(), about({ id: 'i2', test: STOPPED }))
  await mount()
  await press(nameOf('Pricing'))
  expect(screen.getAllByRole('link', { name: wide('Your idea') })).toHaveLength(2)
  // The project's own words, in the labels of the buttons.
  expect(unmarkedTexts()).toEqual(['Pricing', 'Call us'])
})
