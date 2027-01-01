import { create } from '@bufbuild/protobuf'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { type GetFilterSchemaResponse, GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry } from '@/hooks/use-event-filters'
import { standardProperties } from '@/lib/well-known-events'
import {
  findStep,
  firstStepWith,
  lacking,
  onlyStepDiffers,
  openedStep,
  useBreakdownStep,
  withStep,
} from './breakdown-step'

// What the events of a step were sent with. Pug's own are listed for every event, also where none of them has one.
const sent = (...own: string[]) =>
  create(GetFilterSchemaResponseSchema, {
    autoPropertyKeys: [
      { name: '$country', count: 9n },
      { name: '$screenName', count: 0n },
    ],
    customPropertyKeys: own.map(name => ({ name, count: 5n })),
  })
const SHOP: Record<string, GetFilterSchemaResponse> = {
  viewed: sent('product_id'),
  added: sent('product_id', 'cart_id'),
  started: sent('cart_id', 'payment_method'),
  paid: sent('payment_method', 'order_id'),
}
const STEPS = Object.values(SHOP)

it.each([
  ['the first of two steps that have it', ['payment_method'], 3],
  ['the last step where no other has it', ['order_id'], 4],
  ['step 1 where they all have it', ['$country'], 1],
  ['the first that has both', ['$country', 'cart_id'], 2],
  ['the first with one of two that no step has both of', ['order_id', 'product_id'], 1],
  ['step 1 where none has it', ['plan'], 1],
  ['step 1 where it is listed and never sent', ['$screenName'], 1],
])('takes the values from %s', (_, properties, step) => expect(firstStepWith(STEPS, properties)).toBe(step))

it('goes by the steps it knows', () => {
  expect(firstStepWith([undefined, ...STEPS.slice(1)], ['payment_method'])).toBe(3)
  expect(firstStepWith([undefined, undefined], ['payment_method'])).toBeUndefined()
  expect(firstStepWith([], ['payment_method'])).toBeUndefined()
})

it('says what a step was sent without', () => {
  expect(lacking(SHOP.viewed, ['payment_method', '$country', '$screenName'])).toEqual(['payment_method', '$screenName'])
  expect(lacking(undefined, ['payment_method'])).toBeUndefined()
})

// It can bring any property once it comes in.
describe('an event that has not come in yet', () => {
  // Nothing is counted of it, neither what it always brings nor Pug's own.
  const unseen = {
    ...create(GetFilterSchemaResponseSchema, {
      autoPropertyKeys: [{ name: '$country' }],
      customPropertyKeys: standardProperties('wishlist_added'),
    }),
    unseen: true,
  }

  it('is without a property only where Pug knows', () => {
    expect(lacking(unseen, ['productId', 'price'])).toEqual([])
    expect(lacking(unseen, ['productId', 'cart_id'])).toBeUndefined()
    expect(lacking(unseen, ['$country'])).toBeUndefined()
  })

  it.each([
    [
      'is taken where it always has the property',
      [SHOP.viewed, unseen, sent('productId'), SHOP.paid],
      ['productId'],
      2,
    ],
    ['is taken where only the last step has it', [SHOP.viewed, unseen, SHOP.paid], ['payment_method'], 2],
    ['is taken where no other step has it', [SHOP.viewed, unseen, SHOP.added], ['payment_method'], 2],
    ['is taken before a last step without it', [unseen, SHOP.viewed], ['payment_method'], 1],
    ['is left for a step that has it', [unseen, SHOP.viewed, SHOP.started, SHOP.paid], ['payment_method'], 3],
    ['is left for a step with one of two', [unseen, SHOP.viewed, SHOP.paid], ['product_id', 'plan'], 2],
    ['is not taken as the last step', [SHOP.viewed, unseen], ['payment_method'], 1],
  ])('%s', (_, steps, properties, step) => expect(firstStepWith(steps, properties)).toBe(step))
})

// The last step is where nothing comes after it to compare.
it.each<[string, (GetFilterSchemaResponse | undefined)[], boolean, number | undefined]>([
  [
    'nothing while one that is still read can have it',
    [SHOP.viewed, undefined, SHOP.started, SHOP.paid],
    true,
    undefined,
  ],
  ['the first with it once only later ones are read', [SHOP.viewed, SHOP.added, SHOP.started, undefined], true, 3],
  ['the last where no other has it', [SHOP.viewed, SHOP.added, SHOP.paid], false, 3],
  ['one that could not be read before the last', [SHOP.viewed, undefined, SHOP.paid], false, 2],
  ['one that could not be read where no other has it', [SHOP.viewed, undefined, SHOP.added], false, 2],
  ['step 1 where none could be read', [undefined, undefined, undefined], false, 1],
])('finds %s', (_, steps, loading, step) => expect(findStep(steps, ['payment_method'], loading)).toBe(step))

const split = (breakdownStep?: number, property = 'payment_method') =>
  create(InsightQuerySpecSchema, { insightType: InsightType.FUNNEL, breakdowns: [{ property }], breakdownStep })

it('splits by another step, and by the first as a query that names none', () => {
  expect(withStep(split(4), 3)).toEqual(split(3))
  expect(withStep(split(4), 1)).toEqual(split())
})

it('tells a found step from an edit', () => {
  expect(onlyStepDiffers(split(4), split(3))).toBe(true)
  expect(onlyStepDiffers(split(4), split())).toBe(true)
  expect(onlyStepDiffers(split(3), split(3))).toBe(false)
  expect(onlyStepDiffers(split(4), split(3, 'cart_id'))).toBe(false)
})

describe('the step of a split', () => {
  const [viewed, added, started, paid] = Object.keys(SHOP).map(kind => createEntry(kind))
  const READ = { read: Object.keys(SHOP), loading: false }
  const UNREAD: typeof READ = { read: [], loading: true }
  type Page = typeof READ & { rows: (typeof viewed)[]; breakdowns: string[]; written?: InsightQuerySpec }
  const FUNNEL: Page = { rows: [viewed, added, started, paid], breakdowns: ['payment_method'], ...READ }
  // A page whose funnel changes, opened with a split by a step, or as another chart. `split` is what its two controls do.
  const open = (step: number | 'another chart', first: Partial<Page> = {}) => {
    let page = { ...FUNNEL, ...first }
    const insightType = step === 'another chart' ? InsightType.TRENDS : InsightType.FUNNEL
    const breakdownStep = step === 'another chart' || step === 1 ? undefined : step
    const opened = openedStep({ insightType, breakdowns: page.breakdowns, breakdownStep }, page.rows)
    const { result, rerender } = renderHook(
      ({ rows, breakdowns, read, loading, written }: Page) =>
        useBreakdownStep({
          rows,
          breakdowns,
          schemaOf: kind => (read.includes(kind) ? SHOP[kind] : undefined),
          loading,
          opened,
          written,
        }),
      { initialProps: page },
    )
    const change = (next: Partial<Page>) => {
      page = { ...page, ...next }
      rerender(page)
    }
    return {
      step: () => result.current.breakdownStep,
      pick: (step: number) => act(() => result.current.pickBreakdownStep(step)),
      split: (...breakdowns: string[]) => {
        act(() => result.current.onSplit(breakdowns))
        change({ breakdowns })
      },
      change,
    }
  }

  it('is the first that has the property once a breakdown is added', () => {
    const page = open(1, { breakdowns: [] })
    expect(page.step()).toBeUndefined()
    page.split('payment_method')
    expect(page.step()).toBe(3)
    page.split('payment_method', '$country')
    expect(page.step()).toBe(3)
    page.split('$country')
    expect(page.step()).toBeUndefined()
  })

  it('is step 1 for a funnel that was saved without one, until its split changes', () => {
    const page = open(1)
    expect(page.step()).toBeUndefined()
    page.split('payment_method', '$country')
    expect(page.step()).toBe(3)
  })

  it('is found for a chart that becomes a funnel', () => expect(open('another chart').step()).toBe(3))

  it('stays with its event, whichever are taken out before it', () => {
    const page = open(3)
    page.change({ rows: [added, started, paid] })
    expect(page.step()).toBe(2)
    page.change({ rows: [started, paid] })
    expect(page.step()).toBeUndefined()
  })

  it('stays as it was picked for whatever its events have', () => {
    const page = open(1, { breakdowns: ['cart_id'] })
    page.split('product_id')
    expect(page.step()).toBeUndefined()
    page.pick(2)
    expect(page.step()).toBe(2)
    page.split('product_id', 'cart_id')
    expect(page.step()).toBe(2)
    page.split('payment_method')
    expect(page.step()).toBe(3)
  })

  it('goes by a step that was picked though its events lack the property', () => {
    const page = open('another chart')
    page.pick(2)
    expect(page.step()).toBe(2)
    page.pick(1)
    expect(page.step()).toBeUndefined()
  })

  it('is another one where the picked one is gone or the last', () => {
    const page = open(3)
    page.change({ rows: [viewed, added, paid] })
    expect(page.step()).toBe(3)
    page.change({ rows: [viewed, added, started], breakdowns: ['cart_id'] })
    expect(page.step()).toBe(2)
    // And back again.
    page.change({ rows: [viewed, added, started, paid] })
    expect(page.step()).toBe(3)
  })

  it('goes on as it was opened while nobody knows what the events have', () => {
    const page = open(2, UNREAD)
    expect(page.step()).toBe(2)
    page.split('payment_method', '$country')
    expect(page.step()).toBe(2)
    page.change(READ)
    expect(page.step()).toBe(2)
  })

  // No chart is drawn or saved by the last step. So nobody keeps one by a step that is only taken for now.
  describe('while the properties of its events are read', () => {
    it.each<[string, number | 'another chart', string[]]>([
      ['a breakdown that was just added', 1, []],
      ['a chart that just became a funnel', 'another chart', ['payment_method']],
      ['one that was opened by it', 4, ['payment_method']],
    ])('is the last of %s', (_, step, breakdowns) => {
      const page = open(step, { ...UNREAD, breakdowns })
      if (breakdowns.length === 0) page.split('payment_method')
      expect(page.step()).toBe(4)
      page.change(READ)
      expect(page.step()).toBe(3)
    })

    it('is found once no unread one can come before it', () => {
      const page = open(1, { breakdowns: [], read: ['viewed', 'added', 'started'], loading: true })
      page.split('payment_method')
      expect(page.step()).toBe(3)
      page.split('order_id')
      expect(page.step()).toBe(4)
      page.split('product_id')
      expect(page.step()).toBeUndefined()
    })

    it('stays found as an event is taken out', () => {
      const page = open(1, { breakdowns: [] })
      page.split('plan')
      expect(page.step()).toBeUndefined()
      page.change({ rows: [viewed, added, paid], loading: true })
      expect(page.step()).toBeUndefined()
    })

    it('is step 1 once they could not be read', () => {
      const page = open(1, { ...UNREAD, breakdowns: [] })
      page.split('payment_method')
      expect(page.step()).toBe(4)
      page.change({ loading: false })
      expect(page.step()).toBeUndefined()
    })
  })

  // The board finds that one, and the tile is drawn by it.
  describe('in the settings of a tile', () => {
    const tile = (breakdownStep?: number, property = 'payment_method') =>
      create(InsightQuerySpecSchema, {
        insightType: InsightType.FUNNEL,
        events: Object.keys(SHOP).map(kind => ({ event: { kind } })),
        breakdowns: [{ property }],
        breakdownStep,
      })

    it('is its own, which the settings never find before it', () => {
      const page = open(4, { ...UNREAD, written: tile(4) })
      page.change(READ)
      expect(page.step()).toBe(4)
      page.change({ written: tile(3) })
      expect(page.step()).toBe(3)
      page.change({ written: tile() })
      expect(page.step()).toBeUndefined()
    })

    it.each<[string, Partial<Page>, number | undefined]>([
      ['another breakdown', { breakdowns: ['cart_id'] }, 2],
      ['one breakdown more', { breakdowns: ['payment_method', '$country'] }, 3],
      ['an event less', { rows: [added, started, paid] }, 2],
      ['its events in another order', { rows: [started, viewed, added, paid] }, undefined],
    ])('is found at once for %s, in the same edit', (_, next, step) => {
      const page = open(4, { written: tile(4) })
      expect(page.step()).toBe(4)
      page.change(next)
      expect(page.step()).toBe(step)
    })

    it('is the one that was picked, whatever the tile still has', () => {
      const page = open(4, { written: tile(3) })
      page.pick(2)
      expect(page.step()).toBe(2)
    })
  })

  // Only a saved one can have such an event, and the form has no row for it.
  it('is found past an event without a name', () => {
    const { id } = openedStep({ insightType: InsightType.FUNNEL, breakdowns: ['plan'], breakdownStep: 3 }, [
      viewed,
      createEntry(''),
      started,
    ])
    expect(id).toBe(started.id)
  })
})
