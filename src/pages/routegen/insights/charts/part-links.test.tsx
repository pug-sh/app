import { create } from '@bufbuild/protobuf'
import { act, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { use } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { eventsAsked } from '@/test/events-asked'
import { SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { PartLinksContext, PartLinksProvider } from './part-links'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return { savedEventsRPCAtom: atom(savedEventsRPC) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Acme' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

const WEEK = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-07T23:59:59.999Z') }

// The link of the chart's second line.
const Line = () => {
  const events = use(PartLinksContext)?.({ events: [1] }).events
  return events ? <a href={events.href}>See events</a> : null
}
const show = async (...kinds: string[]) => {
  const events = kinds.map(kind => ({ event: { kind } }))
  const spec = create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, events })
  render(
    <Provider store={createStore()}>
      <PartLinksProvider spec={spec} range={WEEK}>
        <Line />
      </PartLinksProvider>
    </Provider>,
  )
  await act(async () => {})
}
const link = () => screen.queryByRole<HTMLAnchorElement>('link')

beforeEach(() => {
  savedEventsRPC.list.mockReset()
})

it('leads from a line to the events of its saved one, once they are known', async () => {
  let land = (_: unknown) => {}
  savedEventsRPC.list.mockReturnValue(new Promise(resolve => (land = resolve)))
  await show('purchase', SIGNED_UP_KIND)
  expect(link()).toBeNull()
  await act(async () => land(create(ListResponseSchema, { savedEvents: [SIGNED_UP] })))
  expect(eventsAsked(link()).events).toEqual(['page_view', 'account_created'])
})

it('asks for none where the chart has none', async () => {
  await show('purchase', 'refund')
  expect(eventsAsked(link()).events).toEqual(['refund'])
  expect(savedEventsRPC.list).not.toHaveBeenCalled()
})
