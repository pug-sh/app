import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import type { EventSchema } from '@/hooks/use-global-filter-schema'
import { standardProperties } from '@/lib/well-known-events'
import { sentence } from '@/test/sentence'
import { CountOncePerChip } from './count-once-per-chip'

const { trackFeature } = vi.hoisted(() => ({ trackFeature: vi.fn() }))
vi.mock('@/analytics/pug', () => ({ trackFeature }))

const sent = (own: string[], system: string[] = []) =>
  create(GetFilterSchemaResponseSchema, {
    customPropertyKeys: own.map(name => ({ name, count: 5n })),
    autoPropertyKeys: system.map(name => ({ name, count: 5n })),
  })
const STEPS = [sent(['level', 'attempt_id'], ['$os']), sent(['attempt_id', 'level', 'reason'], ['$os'])]

const open = ({
  value,
  kindSchemas = STEPS,
  kindError = null,
}: {
  value?: string
  kindSchemas?: EventSchema[] | null
  kindError?: string | null
} = {}) => {
  const onChange = vi.fn()
  render(<CountOncePerChip value={value} onChange={onChange} kindSchemas={kindSchemas} kindError={kindError} />)
  fireEvent.click(screen.getByRole('button', { name: /^Count once per/ }))
  return onChange
}
const offered = () => screen.getAllByRole('option').map(({ textContent }) => textContent)
const pick = (name: string) => fireEvent.click(screen.getByRole('option', { name }))
const HOW_TO = /^Don't see one\? Send the same ID with each of these events, and it shows up here\. How to send it$/

beforeEach(() => trackFeature.mockClear())

it('offers a person first, then what every step was sent with', async () => {
  const onChange = open()
  expect(screen.getByText(/^A person counts once, however often they try\./)).toBeTruthy()
  expect(offered()).toEqual(['Person', 'attempt_id', 'level', '$os'])
  expect(screen.getByRole('option', { checked: true }).textContent).toBe('Person')
  expect(screen.getByRole('group', { name: 'Sent with every step' }).textContent).toBe('attempt_idlevel')
  expect(screen.getByRole('group', { name: 'System' }).textContent).toBe('$os')

  pick('attempt_id')
  expect(onChange.mock.calls).toEqual([['attempt_id']])
  await waitFor(() => expect(screen.queryAllByRole('option')).toEqual([]))
})

describe('before an event has come in', () => {
  const unseen = (kind: string): EventSchema => ({
    ...create(GetFilterSchemaResponseSchema, {
      customPropertyKeys: standardProperties(kind),
      autoPropertyKeys: [{ name: '$os' }],
    }),
    unseen: true,
  })

  // Headed as the filters' lists are: nothing was sent with that step.
  it.each<[string, EventSchema[], string, string[]]>([
    ['the others were sent with', [...STEPS, unseen('purchase')], 'Custom', ['attempt_id', 'level']],
    [
      'Pug knows all of them to bring',
      [unseen('checkout_started'), unseen('purchase')],
      'Standard',
      ['productId', 'amount', 'currency'],
    ],
  ])('offers what %s', (_, kindSchemas, heading, names) => {
    open({ kindSchemas })
    expect(screen.getByRole('group', { name: heading }).textContent).toBe(names.join(''))
    expect(screen.queryByRole('group', { name: 'Sent with every step' })).toBeNull()
  })
})

// The name of a property is the customer's.
it('counts its use without the name of what was picked', () => {
  open()
  pick('attempt_id')
  expect(trackFeature.mock.calls).toEqual([
    [{ featureId: 'insights.count_once_per', featureName: 'Count a funnel once per property' }],
  ])
})

it('goes back to a person', () => {
  const onChange = open({ value: 'attempt_id' })
  expect(screen.getByRole('option', { checked: true }).textContent).toBe('attempt_id')
  pick('Person')
  expect(onChange.mock.calls).toEqual([[undefined]])
  expect(trackFeature).not.toHaveBeenCalled()
})

it('changes nothing where what is picked was already', () => {
  const onChange = open({ value: 'attempt_id' })
  pick('attempt_id')
  expect(onChange).not.toHaveBeenCalled()
  expect(trackFeature).not.toHaveBeenCalled()
})

it('keeps one that a later step was never sent with, and ticks none in its list', () => {
  open({ value: 'checkout_id' })
  expect(screen.getByRole('button', { name: /^Count once per/ }).textContent).toBe('Count once percheckout_id')
  expect(offered()).toEqual(['Person', 'attempt_id', 'level', '$os'])
  expect(screen.queryByRole('option', { checked: true })).toBeNull()
})

it('says how to send an ID where the steps share none', () => {
  open({ kindSchemas: [sent(['currency', 'cart_id'], ['$os']), sent(['currency', 'order_id'], ['$os'])] })
  expect(offered()).toEqual(['Person', 'currency', '$os'])
  expect(screen.getByText(sentence(HOW_TO))).toBeTruthy()
  expect(screen.getByRole('link', { name: 'How to send it' }).getAttribute('href')).toBe(
    'https://docs.pug.sh/get-started/concepts/#an-id-for-each-try',
  )
})

it('says it where a search finds nothing too, and otherwise not beside an ID', () => {
  open()
  expect(screen.queryByText(sentence(HOW_TO))).toBeNull()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'checkout' } })
  expect(screen.queryByRole('option')).toBeNull()
  expect(screen.getByText(sentence(HOW_TO))).toBeTruthy()
})

it.each([
  ['the properties of all steps are known', { kindSchemas: null }, 'Loading...'],
  [
    'one of them failed to load',
    { kindSchemas: null, kindError: 'Filter schemas failed for: cart.' },
    'Failed to load',
  ],
  ['there is a step', { kindSchemas: [] }, 'Pick an event to start'],
])('offers a person alone until %s', (_, state, says) => {
  open(state)
  expect(offered()).toEqual(['Person'])
  expect(screen.getByText(says)).toBeTruthy()
  expect(screen.queryByText(sentence(HOW_TO))).toBeNull()
})
