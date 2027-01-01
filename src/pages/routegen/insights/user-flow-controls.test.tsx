import { create } from '@bufbuild/protobuf'
import { DurationSchema } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EventNameMetaSchema,
  GetFilterSchemaResponseSchema,
  PropertySource,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { UserFlowQuery_NodeKind } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'
import { DEFAULT_USER_FLOW_CONFIG, type UserFlowConfig } from './user-flow'
import { UserFlowControls } from './user-flow-controls'

const { getFilterSchema } = vi.hoisted(() => ({ getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ getFilterSchema, getPropertyValues: vi.fn() }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, projectHeaderAtom: atom({ 'x-project-id': 'p1' }) }
})

const EVENTS = ['price_list_opened', 'cart_added', 'purchase'].map(name => create(EventNameMetaSchema, { name }))
const SCHEMA = create(GetFilterSchemaResponseSchema, { autoPropertyKeys: [{ name: '$browser' }] })

const wholesale: ActiveFilter = {
  kind: 'single',
  property: 'list',
  source: PropertySource.CUSTOM,
  operator: FilterOperator.EQUALS,
  value: 'wholesale',
}
const event = (kind: string, ...filters: ActiveFilter[]) => ({ kind, filters })
const PRICE_LIST = event('price_list_opened')
const PURCHASE = event('purchase')

// The controls as a page holds them, and a look at what they hold.
const draw = async (flow: Partial<UserFlowConfig>, props: { asksWho?: boolean; unseen?: string[] } = {}) => {
  let latest: UserFlowConfig = { ...DEFAULT_USER_FLOW_CONFIG, ...flow }
  const Page = () => {
    const [config, setConfig] = useState(latest)
    latest = config
    return (
      <UserFlowControls
        config={config}
        onChange={setConfig}
        schema={SCHEMA}
        schemaError={null}
        events={EVENTS}
        unseen={[]}
        {...props}
      />
    )
  }
  await act(async () => {
    render(<Page />)
  })
  return () => latest
}
const press = async (name: string | RegExp) => {
  await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
}
// From a chip's list, once it is open.
const pick = async (chip: string | RegExp, choice: string | RegExp) => {
  await press(chip)
  const list = within(await screen.findByRole('dialog'))
  const found = list.queryByRole('option', { name: choice }) ?? list.getByRole('button', { name: choice })
  await act(async () => void fireEvent.click(found))
}
const reads = () => screen.getByText(/^What people did/).textContent
const offered = async (chip: RegExp) => {
  await press(chip)
  return within(await screen.findByRole('dialog'))
    .getAllByRole('button')
    .map(({ textContent }) => textContent)
}

beforeEach(() => {
  clearSchemaCache()
  getFilterSchema
    .mockReset()
    .mockResolvedValue(create(GetFilterSchemaResponseSchema, { customPropertyKeys: [{ name: 'list', count: 5n }] }))
})

describe('the sentence of a user flow', () => {
  it.each<[UserFlowConfig['form'], string]>([
    ['start', 'What people did from the start of a visit'],
    ['after', 'What people did after price_list_openedFilter within the same visit'],
    ['before', 'What people did before purchaseFilter within the same visit'],
    ['between', 'What people did between price_list_openedFilter and purchaseFilter within the same visit'],
  ])('reads as one, %s', async (form, sentence) => {
    await draw({ form, from: PRICE_LIST, to: PURCHASE })
    expect(reads()).toBe(sentence)
  })

  it('asks for the events that are still to pick', async () => {
    const config = await draw({ form: 'between' })
    expect(reads()).toBe('What people did between Event and Event within the same visit')

    await act(async () => void fireEvent.click(screen.getAllByRole('button', { name: 'Event' })[1]))
    await act(async () => void fireEvent.click(await screen.findByRole('option', { name: /purchase/ })))
    expect(config()).toMatchObject({ from: event(''), to: PURCHASE })
  })

  it('takes an event that has not come in, and says so of it', async () => {
    const config = await draw({ form: 'after' })
    await press('Event')
    fireEvent.change(await screen.findByPlaceholderText('Search or type a name...'), {
      target: { value: 'wishlist_added' },
    })
    await act(async () => void fireEvent.click(await screen.findByRole('option', { name: /wishlist_added/ })))
    expect(config().from).toEqual(event('wishlist_added'))
  })

  it('says which of its events has not come in', async () => {
    await draw({ form: 'between', from: PRICE_LIST, to: event('wishlist_added') }, { unseen: ['wishlist_added'] })
    expect(screen.getByText('none yet').closest('button')?.textContent).toContain('wishlist_added')
    expect(screen.getAllByText('none yet')).toHaveLength(1)
  })

  it('takes its event along to another form', async () => {
    const config = await draw({ form: 'after', from: PRICE_LIST })
    await pick('after', /^before/)

    expect(config()).toMatchObject({ form: 'before', to: PRICE_LIST })
    expect(reads()).toContain('before price_list_opened')
  })

  it('says in its list what each form is for', async () => {
    await draw({})
    expect(await offered(/^from the start/)).toEqual([
      'from the start of a visitThe first steps of every visit',
      'afterWhat they did next',
      'beforeWhat led to an event',
      'betweenOn the way from one event to another, or instead of it',
    ])
  })

  // A filter is about the properties of its event.
  it('drops the filters of an event with it, and keeps them when the same one is picked', async () => {
    const config = await draw({ form: 'after', from: event('price_list_opened', wholesale) })
    await pick('price_list_opened', /price_list_opened/)
    expect(config().from.filters).toEqual([wholesale])

    await pick('price_list_opened', /cart_added/)
    expect(config().from).toEqual(event('cart_added'))
  })

  it('offers the properties of the event beside a filter', async () => {
    await draw({ form: 'between', from: PRICE_LIST, to: PURCHASE })
    const asked = getFilterSchema.mock.calls.map(([{ eventKind }]) => eventKind)
    expect(asked.sort()).toEqual(['price_list_opened', 'purchase'])

    await act(async () => void fireEvent.click(screen.getAllByRole('button', { name: 'Filter' })[0]))
    expect(await screen.findByRole('option', { name: /list/ })).toBeTruthy()
    expect(screen.queryByText('$browser')).toBeNull()
  })

  // An assistant can ask for one, such as any event on the price list's page.
  it('names an event of any kind, with its filters', async () => {
    const config = await draw({ form: 'after', from: event('', wholesale) })
    expect(reads()).toMatch(/^What people did after Any event.*wholesale.*Filter within the same visit$/)

    await pick('Any event', /cart_added/)
    expect(config().from).toEqual(event('cart_added'))
  })
})

describe('how far a path goes', () => {
  const seconds = (within: UserFlowConfig['within']) => within && Number(within.seconds)

  it('is the same visit, or days', async () => {
    const config = await draw({ form: 'after', from: PRICE_LIST })
    await pick('the same visit', '7 days')
    expect(seconds(config().within)).toBe(604_800)

    await pick('7 days', /^the same visit/)
    expect(config().within).toBeUndefined()
  })

  it('names one that a funnel or an assistant came with, among the usual ones', async () => {
    const within = create(DurationSchema, { seconds: 7_200n })
    await draw({ form: 'after', from: PRICE_LIST, within })

    expect(await offered(/^2 hours/)).toEqual([
      'the same visitUntil 30 minutes pass without an event',
      '2 hours',
      '1 day',
      '7 days',
      '30 days',
    ])
  })
})

describe('what counts as a step', () => {
  it.each<[UserFlowConfig['form'], string, string]>([
    ['start', '2', '11'],
    ['after', '1', '10'],
    ['before', '1', '10'],
    ['between', '2', '10'],
  ])('counts them %s', async (form, first, last) => {
    await draw({ form, from: PRICE_LIST, to: PURCHASE })
    const steps = await offered(/^steps/)
    expect([steps[0], steps.at(-1)]).toEqual([first, last])
  })

  it('is every event, or one with its filters', async () => {
    const config = await draw({})
    await pick('every event', /cart_added/)
    expect(config().scope).toEqual(event('cart_added'))
    expect(screen.getByRole('button', { name: 'Filter' })).toBeTruthy()

    await pick('cart_added', 'every event')
    expect(config().scope).toEqual(event(''))
    expect(screen.queryByRole('button', { name: 'Filter' })).toBeNull()
  })

  it('names what was left out, and takes it back', async () => {
    const config = await draw({ form: 'after', from: PRICE_LIST, leaveOut: ['cart_added', 'heartbeat'] })
    await press('Show cart_added again')
    expect(config().leaveOut).toEqual(['heartbeat'])
    expect(screen.getByText('heartbeat')).toBeTruthy()
  })

  // From the start of a visit there is nothing to leave out yet.
  it('has nothing left out from the start of a visit', async () => {
    await draw({ leaveOut: ['heartbeat'] })
    expect(screen.queryByText('heartbeat')).toBeNull()
  })

  // What was left out is a name of an event, or a value of the property.
  it('forgets what was left out when the steps become something else', async () => {
    const left = { form: 'after', from: PRICE_LIST, leaveOut: ['heartbeat'] } as const
    const config = await draw({ ...left, leaveOut: [...left.leaveOut] })
    await pick(/^nodes/, 'Property')
    expect(config()).toMatchObject({ nodeKind: UserFlowQuery_NodeKind.PROPERTY, leaveOut: [] })
  })
})

// The page has a switch above the chart. A tile's editor has no chart, so it asks here.
describe('whose paths a tile shows', () => {
  it('are of those who got there, or of the others', async () => {
    const config = await draw({ form: 'between', from: PRICE_LIST, to: PURCHASE }, { asksWho: true })
    await pick(/^people/, "who didn't get there")
    expect(config().didNotArrive).toBe(true)
  })

  it.each<UserFlowConfig['form']>(['start', 'after', 'before'])('are of everybody %s', async form => {
    await draw({ form, from: PRICE_LIST, to: PURCHASE }, { asksWho: true })
    expect(screen.queryByRole('button', { name: /^people/ })).toBeNull()
  })

  it('are picked above the chart on a page', async () => {
    await draw({ form: 'between', from: PRICE_LIST, to: PURCHASE })
    expect(screen.queryByRole('button', { name: /^people/ })).toBeNull()
  })
})

it('has no text that nobody marked', async () => {
  speakTestLanguage()
  await draw(
    { form: 'between', from: PRICE_LIST, to: PURCHASE, leaveOut: ['heartbeat'], scope: event('cart_added') },
    { asksWho: true },
  )
  // In what its button is called.
  expect(unmarkedTexts()).toEqual(['heartbeat'])
})
