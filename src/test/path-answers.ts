import { create, type MessageInitShape } from '@bufbuild/protobuf'
import {
  UserFlowNode_Role,
  type UserFlowNodeSchema,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
  UserFlowQuerySchema,
  UserFlowResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'

// What people of a made-up shop did after its price list, before a purchase, and between the two, and how visits start.

const { PICKED, CAME_BACK_LATER, MORE_STEPS, ARRIVED } = UserFlowNode_Role

type Node = MessageInitShape<typeof UserFlowNodeSchema>

const step = (depth: number, label: string, value: number, ended = 0, role?: UserFlowNode_Role): Node => ({
  id: `${depth}:${label}`,
  depth,
  label,
  value: BigInt(value),
  ended: BigInt(ended),
  role,
})
const others = (depth: number, value: number, ended = 0) => ({
  ...step(depth, '$others', value, ended),
  isOthers: true,
})

// Bands from one column to the next: 'cart_added > checkout_started' and how many people it has.
const bands = (depth: number, people: Record<string, number>) =>
  Object.entries(people).map(([way, value]) => {
    const [source, target] = way.split(' > ')
    return { source: `${depth}:${source}`, target: `${depth + 1}:${target}`, value: BigInt(value) }
  })

const query = (init: MessageInitShape<typeof UserFlowQuerySchema>) =>
  create(UserFlowQuerySchema, { nodeKind: UserFlowQuery_NodeKind.EVENT_KIND, ...init })
const PRICE_LIST = { kind: 'price_list_opened' }
const PURCHASE = { kind: 'purchase' }

/** What a chart calls a step, and its share or its people, without the name of its end. */
export const labelOf = (step: Element) =>
  [...step.querySelectorAll('text:not([data-end-name])')].map(({ textContent }) => textContent).join('')

/** A fifth of a thousand people did nothing after the price list. */
export const AFTER = {
  query: query({ after: PRICE_LIST, maxHops: 2 }),
  result: create(UserFlowResultSchema, {
    nodes: [
      step(0, 'price_list_opened', 1000, 200, PICKED),
      step(1, 'cart_added', 500, 100),
      step(1, 'faq_opened', 200, 88),
      others(1, 100),
      step(2, 'checkout_started', 400, 250),
      step(2, 'price_list_opened', 112, 12),
      others(2, 100, 4),
    ],
    links: [
      ...bands(0, {
        'price_list_opened > cart_added': 500,
        'price_list_opened > faq_opened': 200,
        'price_list_opened > $others': 100,
      }),
      ...bands(1, {
        'cart_added > checkout_started': 300,
        'cart_added > $others': 100,
        'faq_opened > price_list_opened': 112,
        '$others > checkout_started': 100,
      }),
    ],
    total: 1000n,
    pending: 0n,
  }),
}

/** Everything leads to the purchase, in the last column. An eighth of 800 people did nothing before it. */
export const BEFORE = {
  query: query({ before: PURCHASE, maxHops: 2 }),
  result: create(UserFlowResultSchema, {
    nodes: [
      step(0, 'cart_added', 540, 40),
      step(0, 'product_viewed', 96),
      step(1, 'checkout_started', 600, 60),
      step(1, 'coupon_tried', 96),
      others(1, 4, 4),
      step(2, 'purchase', 800, 100, PICKED),
    ],
    links: [
      ...bands(0, { 'cart_added > checkout_started': 540, 'product_viewed > coupon_tried': 96 }),
      ...bands(1, { 'checkout_started > purchase': 600, 'coupon_tried > purchase': 96, '$others > purchase': 4 }),
    ],
    total: 800n,
  }),
}

/** 360 of the thousand bought something: 20 of them at once, and 140 after more steps than there is room for. */
export const GOT_THERE = {
  query: query({ after: PRICE_LIST, before: PURCHASE, maxHops: 3 }),
  result: create(UserFlowResultSchema, {
    nodes: [
      step(0, 'price_list_opened', 360, 0, PICKED),
      step(1, 'cart_added', 200),
      step(1, 'checkout_started', 80),
      step(1, 'faq_opened', 60),
      step(1, '$arrived', 20, 0, ARRIVED),
      step(2, 'checkout_started', 120),
      step(2, '$more_steps', 140, 0, MORE_STEPS),
      step(2, '$arrived', 100, 0, ARRIVED),
      step(3, 'purchase', 360, 0, PICKED),
    ],
    links: [
      ...bands(0, {
        'price_list_opened > cart_added': 200,
        'price_list_opened > checkout_started': 80,
        'price_list_opened > faq_opened': 60,
        'price_list_opened > $arrived': 20,
      }),
      ...bands(1, {
        'cart_added > checkout_started': 100,
        'cart_added > $more_steps': 60,
        'cart_added > $arrived': 40,
        'checkout_started > $more_steps': 50,
        'checkout_started > $arrived': 30,
        'faq_opened > checkout_started': 20,
        'faq_opened > $more_steps': 30,
        'faq_opened > $arrived': 10,
        '$arrived > $arrived': 20,
      }),
      ...bands(2, { 'checkout_started > purchase': 120, '$more_steps > purchase': 140, '$arrived > purchase': 100 }),
    ],
    total: 1000n,
    arrived: 360n,
    pending: 0n,
  }),
}

/** What the other 640 did instead, within a week. 107 of them still have time. */
export const DID_NOT = {
  query: query({
    after: PRICE_LIST,
    before: PURCHASE,
    within: { seconds: 604_800n },
    didNotArrive: true,
    maxHops: 2,
  }),
  result: create(UserFlowResultSchema, {
    nodes: [
      step(0, 'price_list_opened', 640, 210, PICKED),
      step(1, 'product_viewed', 150, 50),
      step(1, 'faq_opened', 120, 53),
      step(1, '$came_back_later', 100, 0, CAME_BACK_LATER),
      others(1, 60, 60),
      step(2, 'product_viewed', 100, 100),
      step(2, 'cart_added', 100, 90),
      step(2, 'price_list_opened', 67, 60),
    ],
    links: [
      ...bands(0, {
        'price_list_opened > product_viewed': 150,
        'price_list_opened > faq_opened': 120,
        'price_list_opened > $came_back_later': 100,
        'price_list_opened > $others': 60,
      }),
      ...bands(1, {
        '$came_back_later > product_viewed': 100,
        'product_viewed > cart_added': 100,
        'faq_opened > price_list_opened': 67,
      }),
    ],
    total: 1000n,
    arrived: 360n,
    pending: 107n,
    finalTime: { seconds: 1_798_848_000n },
  }),
}

/** How a thousand visits start. A quarter of them had one step alone. */
export const VISITS = {
  query: query({ groupBy: UserFlowQuery_GroupBy.SESSION, maxHops: 2 }),
  result: create(UserFlowResultSchema, {
    nodes: [
      step(0, 'page_view', 800, 200),
      step(0, 'app_open', 200, 50),
      step(1, 'price_list_opened', 500, 100),
      step(1, 'faq_opened', 150, 62),
      others(1, 100),
      step(2, 'cart_added', 400, 250),
      step(2, 'page_view', 88, 12),
      others(2, 100, 4),
    ],
    links: [
      ...bands(0, {
        'page_view > price_list_opened': 500,
        'page_view > $others': 100,
        'app_open > faq_opened': 150,
      }),
      ...bands(1, { 'price_list_opened > cart_added': 400, 'faq_opened > page_view': 88, '$others > $others': 100 }),
    ],
    total: 1000n,
  }),
}
