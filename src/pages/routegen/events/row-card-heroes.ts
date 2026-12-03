import type { JsonObject } from '@bufbuild/protobuf'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { resolveKind } from '@/lib/event-aliases'
import { structGet, structToEntries } from '@/lib/struct'

// The top of an Events hover card: what an event is about, drawn for its kind. The event card leads with the page it
// happened on. The Properties card leads with what a well-known event's own fields say, each kind in its own shape:
// a receipt for a purchase, a ticket for a coupon, a search box for a search, where on the page a click landed. What a
// hero draws is left out of the rows under it.

// Where a click landed, as fractions of the window, and the window's shape (width over height).
type Spot = { left: number; top: number; aspect: number }

export type Tone = 'neutral' | 'caution' | 'negative'
type MediaAction = 'start' | 'play' | 'pause' | 'seek' | 'end'

export type CardHero =
  | { type: 'page'; title?: string; host?: string; path?: string }
  | { type: 'screen'; name: string; detail?: string }
  | { type: 'product'; name?: string; id?: string; price?: string; detail?: string; saved?: 'added' | 'removed' }
  | {
      type: 'cart-line'
      change: 'add' | 'remove'
      name?: string
      quantity?: number
      total: string
      each?: string
      detail?: string
    }
  | { type: 'cart'; stage: 'cart' | 'checkout'; items?: number; total?: string }
  | { type: 'step'; step?: string; index?: number }
  | {
      type: 'receipt'
      item?: string
      quantity?: number
      detail?: string
      total: string
      payment?: string
      order?: string
    }
  | { type: 'refund'; total: string; reason?: string; order?: string }
  | { type: 'coupon'; off?: string; code?: string; removed: boolean; reason?: string }
  | { type: 'list'; name?: string; items?: number; detail?: string }
  | { type: 'search'; query: string }
  | { type: 'result'; query?: string; index: number; item?: string }
  | { type: 'recommendation'; clicked: boolean; index?: number; source?: string; item?: string }
  | { type: 'filter'; key: string; value?: string }
  | { type: 'sort'; key: string; direction?: 'asc' | 'desc' }
  | { type: 'article'; title: string; detail?: string }
  | {
      type: 'media'
      medium: 'video' | 'audio'
      action: MediaAction
      at?: string
      from?: string
      forward?: boolean
      id?: string
    }
  | { type: 'depth'; percent: number; pixels?: string }
  | { type: 'click'; variant: 'click' | 'rage' | 'dead'; spot?: Spot; text?: string; selector?: string; count?: number }
  | { type: 'form'; stage: 'start' | 'submit'; name: string; action?: string }
  | {
      type: 'error'
      tone: Tone
      label: string
      handled?: boolean
      code?: string
      message?: string
      frame?: string
    }
  | { type: 'notification'; state: 'received' | 'clicked' | 'dismissed'; channel?: string; campaign?: string }
  | { type: 'nps'; score: number; comment?: string }
  | { type: 'feedback'; comment: string; detail?: string }
  | { type: 'release'; version?: string; previous?: string; source?: string }
  | {
      type: 'billing'
      state: string
      tone: Tone
      plan?: string
      previous?: string
      money?: string
      reason?: string
    }

// ── Reading properties ──────────────────────────────────────────────────────

const numberOf = (value: string | undefined) => {
  if (value === undefined || value.trim() === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

// A position in a list: the schemas count from zero.
const indexOf = (n: number | undefined) => (n !== undefined && Number.isInteger(n) && n >= 0 ? n : undefined)

const clamp = (n: number) => Math.min(1, Math.max(0, n))

// Figures read in en-US, as the dashboard's others do.
const formatNumber = (n: number) => n.toLocaleString('en-US')

// Reads an event's properties for a hero, noting each one drawn, so the card's rows can leave it out.
const reader = (customProperties: JsonObject | undefined) => {
  const fields = new Map(structToEntries(customProperties))
  const keys: string[] = []
  const take = (key: string) => {
    const value = fields.get(key)
    if (!value) return undefined
    keys.push(key)
    return value
  }
  // A number is drawn only when it is one; anything else stays a row.
  const takeNumber = (key: string) => {
    const n = numberOf(fields.get(key))
    if (n !== undefined) keys.push(key)
    return n
  }
  const peekNumber = (key: string) => numberOf(fields.get(key))
  return { fields, keys, take, takeNumber, peekNumber }
}

type Reader = ReturnType<typeof reader>

// A code read as words: `changed_mind` reads "Changed mind". A value with spaces is someone's own wording, so only its
// first letter changes.
const humanize = (value: string) => {
  const words = /\s/.test(value) ? value : value.replace(/[_-]+/g, ' ').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// A currency Intl can't format (it takes three-letter codes only) is printed beside the number instead.
const formatMoney = (amount: number, currency: string | undefined) => {
  if (!currency) return formatNumber(amount)
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount)
  } catch {
    return `${formatNumber(amount)} ${currency}`
  }
}

// The money in a field, in the event's currency.
const moneyOf = (r: Reader, key: string) => {
  const amount = r.takeNumber(key)
  return amount === undefined ? undefined : formatMoney(amount, r.take('currency'))
}

// What a product is: its brand and category, whichever it has.
const brandLine = (r: Reader) => {
  const parts = [r.take('brand'), r.take('category')].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

// ── Pages and screens ───────────────────────────────────────────────────────

// A card this narrow has no room for the scheme, or for the slash after a bare host.
export const shortUrl = (url: string) => url.replace(/^[a-z][a-z\d+.-]*:\/\//i, '').replace(/^([^/?#]*)\/$/, '$1')

// The host leads an address bar; the rest of the address follows it, quieter.
const splitUrl = (url: string) => {
  const short = shortUrl(url)
  const cut = short.search(/[/?#]/)
  if (cut === -1) return { host: short }
  return { host: short.slice(0, cut) || undefined, path: short.slice(cut) }
}

export const pageHero = (autoProperties: JsonObject | undefined) => {
  const url = structGet(autoProperties, '$url')
  const title = structGet(autoProperties, '$pageTitle')
  if (!url && !title) return undefined
  return { type: 'page' as const, title: title || undefined, ...(url ? splitUrl(url) : {}) }
}

const screenHero = (r: Reader) => {
  const name = r.take('screen_name')
  if (!name) return undefined
  return { type: 'screen' as const, name, detail: r.take('screen_class') }
}

// ── Shopping ────────────────────────────────────────────────────────────────

const productHero = (r: Reader, saved?: 'added' | 'removed') => {
  const name = r.take('product_name')
  const id = name ? undefined : r.take('product_id')
  const price = moneyOf(r, 'price')
  if (!name && !id && !price) return undefined
  return { type: 'product' as const, name, id, price, detail: brandLine(r), saved }
}

// The cart's badge carries the quantity. A price is each one's, so a quantity past one also multiplies it, and the
// price each is shown beside the total. A count that isn't a whole number stays a row.
const cartLineHero = (r: Reader, change: 'add' | 'remove') => {
  const price = r.takeNumber('price')
  if (price === undefined) return undefined
  const currency = r.take('currency')
  const count = r.peekNumber('quantity')
  const quantity = count !== undefined && Number.isInteger(count) && count > 0 ? r.takeNumber('quantity') : undefined
  return {
    type: 'cart-line' as const,
    change,
    name: r.take('product_name'),
    quantity,
    total: formatMoney(price * (quantity ?? 1), currency),
    each: quantity !== undefined && quantity > 1 ? formatMoney(price, currency) : undefined,
    detail: brandLine(r),
  }
}

const cartHero = (r: Reader, stage: 'cart' | 'checkout') => {
  const items = r.takeNumber('item_count')
  const total = moneyOf(r, 'amount')
  if (items === undefined && total === undefined) return undefined
  return { type: 'cart' as const, stage, items, total }
}

const stepHero = (r: Reader) => {
  const step = r.take('step')
  const index = indexOf(r.peekNumber('step_index'))
  if (!step && index === undefined) return undefined
  if (index !== undefined) r.takeNumber('step_index')
  return { type: 'step' as const, step: step && humanize(step), index }
}

// A purchase's amount is the order's total, so its quantity counts the item line rather than multiplying it.
const receiptHero = (r: Reader) => {
  const total = moneyOf(r, 'amount')
  if (!total) return undefined
  const item = r.take('product_name')
  const count = r.peekNumber('quantity')
  const quantity = item && count !== undefined && count > 1 ? r.takeNumber('quantity') : undefined
  const payment = r.take('payment_method')
  return {
    type: 'receipt' as const,
    item,
    quantity,
    detail: brandLine(r),
    total,
    payment: payment && humanize(payment),
    order: r.take('order_id'),
  }
}

const refundHero = (r: Reader) => {
  const total = moneyOf(r, 'amount')
  if (!total) return undefined
  const reason = r.take('reason')
  return { type: 'refund' as const, total, reason: reason && humanize(reason), order: r.take('order_id') }
}

const couponHero = (r: Reader, removed: boolean) => {
  const code = r.take('coupon_code') ?? r.take('coupon_id')
  const off = moneyOf(r, 'discount_amount')
  if (!code && !off) return undefined
  const reason = removed ? r.take('reason') : undefined
  return { type: 'coupon' as const, off, code, removed, reason: reason && humanize(reason) }
}

// A list is often named for its category, which then says nothing twice.
const listHero = (r: Reader) => {
  const listName = r.take('list_name')
  const category = r.fields.get('category')
  const name = listName ?? r.take('category')
  const items = r.takeNumber('item_count')
  if (!name && items === undefined) return undefined
  let detail: string | undefined
  if (listName && category) {
    r.take('category')
    if (category.toLowerCase() !== listName.toLowerCase()) detail = category
  }
  return { type: 'list' as const, name, items, detail }
}

// ── Finding things ──────────────────────────────────────────────────────────

const searchHero = (r: Reader) => {
  const query = r.take('query')
  return query ? { type: 'search' as const, query } : undefined
}

const resultHero = (r: Reader) => {
  const index = indexOf(r.peekNumber('index'))
  if (index === undefined) return searchHero(r)
  r.takeNumber('index')
  return { type: 'result' as const, query: r.take('query'), index, item: r.take('result_id') }
}

const recommendationHero = (r: Reader, clicked: boolean) => {
  const index = indexOf(r.peekNumber('index'))
  const item = r.take('item_id')
  if (index === undefined && !item) return undefined
  if (index !== undefined) r.takeNumber('index')
  const source = r.take('source')
  return { type: 'recommendation' as const, clicked, index, source: source && humanize(source), item }
}

const filterHero = (r: Reader) => {
  const key = r.take('key')
  return key ? { type: 'filter' as const, key, value: r.take('value') } : undefined
}

const SORT_DIRECTIONS = new Map<string, 'asc' | 'desc'>([
  ['asc', 'asc'],
  ['ascending', 'asc'],
  ['desc', 'desc'],
  ['descending', 'desc'],
])

const sortHero = (r: Reader) => {
  const key = r.take('key')
  if (!key) return undefined
  const direction = SORT_DIRECTIONS.get(r.fields.get('direction')?.toLowerCase() ?? '')
  if (direction) r.take('direction')
  return { type: 'sort' as const, key, direction }
}

const articleHero = (r: Reader) => {
  const title = r.take('article_title')
  return title ? { type: 'article' as const, title, detail: r.take('category') } : undefined
}

// ── Media ───────────────────────────────────────────────────────────────────

const MEDIA_ACTIONS = new Map<string, MediaAction>([
  ['started', 'start'],
  ['play', 'play'],
  ['pause', 'pause'],
  ['seeked', 'seek'],
  ['completed', 'end'],
])

// A position is a google.protobuf.Duration, which JSON carries as "75.5s"; some senders send bare seconds.
const secondsOf = (value: string | undefined) => {
  const n = numberOf(value?.trim().replace(/s$/, ''))
  return n !== undefined && n >= 0 ? n : undefined
}

const formatClock = (seconds: number) => {
  const whole = Math.floor(seconds)
  const [hours, minutes] = [Math.floor(whole / 3600), Math.floor((whole % 3600) / 60)]
  const rest = String(whole % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

const mediaHero = (r: Reader, medium: 'video' | 'audio', action: MediaAction) => {
  const id = r.take(`${medium}_id`)
  let at: string | undefined
  let from: string | undefined
  let forward: boolean | undefined
  if (action === 'seek') {
    const [start, end] = [secondsOf(r.fields.get('from_position')), secondsOf(r.fields.get('to_position'))]
    if (start !== undefined && end !== undefined) {
      r.take('from_position')
      r.take('to_position')
      ;[from, at, forward] = [formatClock(start), formatClock(end), end >= start]
    }
  } else if (action === 'play' || action === 'pause') {
    const seconds = secondsOf(r.fields.get('position'))
    if (seconds !== undefined) {
      r.take('position')
      at = formatClock(seconds)
    }
  }
  if (!id && !at) return undefined
  return { type: 'media' as const, medium, action, at, from, forward, id }
}

// ── Scroll depth ────────────────────────────────────────────────────────────

const depthHero = (r: Reader) => {
  const percent = r.takeNumber('percent')
  if (percent === undefined) return undefined
  const pixels = r.takeNumber('scroll_y')
  return {
    type: 'depth' as const,
    percent: Math.round(clamp(percent / 100) * 100),
    pixels: pixels === undefined ? undefined : `${formatNumber(pixels)} px`,
  }
}

// ── Clicks ──────────────────────────────────────────────────────────────────

const CLICK_VARIANTS = new Map<string, 'click' | 'rage' | 'dead'>([
  ['click', 'click'],
  ['rage_click', 'rage'],
  ['dead_click', 'dead'],
])

// The SDK sends where in the window a click landed (clientX and clientY), and the event knows the screen's size but
// not the window's, so the spot is placed on the screen's shape: close enough to see where on the page it was.
const screenOf = (autoProperties: JsonObject | undefined) => {
  const width = numberOf(structGet(autoProperties, '$screenWidth'))
  const height = numberOf(structGet(autoProperties, '$screenHeight'))
  if (width && height) return { width, height }
  const size = structGet(autoProperties, '$screenSize')?.match(/^(\d+)\s*[x×]\s*(\d+)$/i)
  const [w, h] = [Number(size?.[1]), Number(size?.[2])]
  return w && h ? { width: w, height: h } : undefined
}

const clickHero = (r: Reader, variant: 'click' | 'rage' | 'dead', autoProperties: JsonObject | undefined) => {
  const x = r.takeNumber('x')
  const y = r.takeNumber('y')
  if (x === undefined || y === undefined) return undefined

  const text = r.take('text')
  // A rage or dead click names its element. A click names its tag, id and classes, which read as a CSS selector.
  let selector = r.take('element')
  if (!selector) {
    const tag = r.take('tag')?.toLowerCase()
    const id = r.take('id')
    const classes = r.take('class')?.split(/\s+/).filter(Boolean) ?? []
    selector = [tag, id && `#${id}`, ...classes.map(name => `.${name}`)].filter(Boolean).join('') || undefined
  }
  const count = r.takeNumber('click_count')

  const screen = screenOf(autoProperties)
  const spot = screen && {
    left: clamp(x / screen.width),
    top: clamp(y / screen.height),
    aspect: screen.width / screen.height,
  }
  // Coordinates alone, on a screen of no known size, draw nothing: they stay rows.
  if (!spot && !text && !selector) return undefined

  return { type: 'click' as const, variant, spot, text, selector, count }
}

// ── Forms ───────────────────────────────────────────────────────────────────

const formHero = (r: Reader, stage: 'start' | 'submit') => {
  const name = r.take('form_name') ?? r.take('form_id')
  if (!name) return undefined
  return { type: 'form' as const, stage, name, action: stage === 'submit' ? r.take('action') : undefined }
}

// ── Errors ──────────────────────────────────────────────────────────────────

const SEVERITY_TONES = new Map<string, Tone>([
  ['fatal', 'negative'],
  ['critical', 'negative'],
  ['error', 'negative'],
  ['warning', 'caution'],
  ['warn', 'caution'],
])

// The first frame of a stack: V8 writes `at fn (file:line:col)`, Firefox and Safari `fn@file:line:col`.
const firstFrame = (stack: string | undefined) =>
  stack
    ?.split('\n')
    .map(line => line.trim())
    .find(line => /^at\s/.test(line) || /@.+:\d+/.test(line))

const errorHero = (r: Reader) => {
  const code = r.take('error_code')
  const message = r.take('message')
  if (!code && !message) return undefined
  const severity = r.take('severity')
  const unhandled = r.fields.get('unhandled')
  let handled: boolean | undefined
  if (unhandled === 'true' || unhandled === 'false') {
    r.take('unhandled')
    handled = unhandled === 'false'
  }
  const frame = firstFrame(r.fields.get('stack'))
  if (frame) r.take('stack')
  return {
    type: 'error' as const,
    tone: severity ? (SEVERITY_TONES.get(severity.toLowerCase()) ?? 'neutral') : 'negative',
    label: severity ? humanize(severity) : 'Error',
    handled,
    code,
    message,
    frame,
  }
}

// A crash's message usually leads with its exception, `TooManySquirrelsException: viewport overflow`.
const crashHero = (r: Reader) => {
  let code = r.take('error_type')
  let message = r.take('error_message')
  if (!code && !message) return undefined
  const split = code ? undefined : message?.match(/^([A-Za-z_$][\w.$]*):\s+(.+)$/s)
  if (split) [code, message] = [split[1], split[2]]
  return { type: 'error' as const, tone: 'negative' as const, label: 'Crash', code, message }
}

// ── Messages and feedback ───────────────────────────────────────────────────

const NOTIFICATION_STATES = new Map<string, 'received' | 'clicked' | 'dismissed'>([
  ['notification_received', 'received'],
  ['notification_clicked', 'clicked'],
  ['notification_dismissed', 'dismissed'],
])

const CHANNELS = new Map([
  ['push', 'Push notification'],
  ['email', 'Email'],
  ['in_app', 'In-app message'],
  ['sms', 'Text message'],
])

const notificationHero = (r: Reader, state: 'received' | 'clicked' | 'dismissed') => {
  const type = r.take('notification_type')
  const campaign = r.take('campaign_id')
  if (!type && !campaign) return undefined
  const channel = type && (CHANNELS.get(type.toLowerCase().replace(/[-\s]/g, '_')) ?? humanize(type))
  return { type: 'notification' as const, state, channel, campaign }
}

const npsHero = (r: Reader) => {
  const score = r.peekNumber('score')
  if (score === undefined || !Number.isInteger(score) || score < 0 || score > 10) return undefined
  r.takeNumber('score')
  return { type: 'nps' as const, score, comment: r.take('comment') }
}

const feedbackHero = (r: Reader) => {
  const comment = r.take('comment')
  return comment ? { type: 'feedback' as const, comment, detail: r.take('category') } : undefined
}

// ── Apps and billing ────────────────────────────────────────────────────────

const STORES = new Map([
  ['app_store', 'App Store'],
  ['play_store', 'Google Play'],
  ['google_play', 'Google Play'],
  ['testflight', 'TestFlight'],
])

const releaseHero = (r: Reader) => {
  const version = r.take('app_version')
  const previous = r.take('previous_version')
  if (!version && !previous) return undefined
  const source = r.take('install_source')
  return {
    type: 'release' as const,
    version,
    previous,
    source: source && (STORES.get(source.toLowerCase()) ?? humanize(source)),
  }
}

const BILLING = new Map<string, { state: string; tone?: Tone }>([
  ['trial_started', { state: 'Trial started' }],
  ['trial_converted', { state: 'Trial converted' }],
  ['subscription_started', { state: 'Subscribed' }],
  ['subscription_renewed', { state: 'Renewed' }],
  ['subscription_changed', { state: 'Changed plan' }],
  ['subscription_resumed', { state: 'Resumed' }],
  ['subscription_paused', { state: 'Paused', tone: 'caution' }],
  ['subscription_trial_will_end', { state: 'Trial ends soon', tone: 'caution' }],
  ['subscription_canceled', { state: 'Canceled', tone: 'negative' }],
  ['invoice_paid', { state: 'Invoice paid' }],
  ['payment_succeeded', { state: 'Payment succeeded' }],
  ['invoice_failed', { state: 'Invoice failed', tone: 'negative' }],
  ['payment_failed', { state: 'Payment failed', tone: 'negative' }],
  ['refund_failed', { state: 'Refund failed', tone: 'negative' }],
])

const billingHero = (r: Reader, state: string, tone: Tone) => {
  const plan = r.take('plan_name') ?? r.take('new_plan_id') ?? r.take('plan_id')
  const previous = r.take('previous_plan_id')
  const money = moneyOf(r, 'amount')
  if (!plan && !money) return undefined
  const reason = r.take('reason')
  return { type: 'billing' as const, state, tone, plan, previous, money, reason: reason && humanize(reason) }
}

// ── Properties card ─────────────────────────────────────────────────────────

const heroFor = (kind: string, r: Reader, autoProperties: JsonObject | undefined): CardHero | undefined => {
  switch (kind) {
    case 'screen_view':
      return screenHero(r)
    case 'product_viewed':
      return productHero(r)
    case 'wishlist_added':
      return productHero(r, 'added')
    case 'wishlist_removed':
      return productHero(r, 'removed')
    case 'add_to_cart':
      return cartLineHero(r, 'add')
    case 'remove_from_cart':
      return cartLineHero(r, 'remove')
    case 'cart_viewed':
      return cartHero(r, 'cart')
    case 'checkout_started':
      return cartHero(r, 'checkout')
    case 'checkout_step_completed':
      return stepHero(r)
    case 'purchase':
      return receiptHero(r)
    case 'order_refunded':
      return refundHero(r)
    case 'coupon_applied':
      return couponHero(r, false)
    case 'coupon_removed':
      return couponHero(r, true)
    case 'product_list_viewed':
      return listHero(r)
    case 'search':
      return searchHero(r)
    case 'search_result_clicked':
      return resultHero(r)
    case 'recommendation_viewed':
      return recommendationHero(r, false)
    case 'recommendation_clicked':
      return recommendationHero(r, true)
    case 'filter_applied':
      return filterHero(r)
    case 'sort_changed':
      return sortHero(r)
    case 'help_article_viewed':
      return articleHero(r)
    case 'scroll':
      return depthHero(r)
    case 'form_start':
      return formHero(r, 'start')
    case 'form_submit':
      return formHero(r, 'submit')
    case 'error_occurred':
      return errorHero(r)
    case 'app_crashed':
      return crashHero(r)
    case 'nps_submitted':
      return npsHero(r)
    case 'feedback_submitted':
      return feedbackHero(r)
    case 'app_install':
    case 'app_update':
      return releaseHero(r)
  }

  const click = CLICK_VARIANTS.get(kind)
  if (click) return clickHero(r, click, autoProperties)
  const notification = NOTIFICATION_STATES.get(kind)
  if (notification) return notificationHero(r, notification)
  const billing = BILLING.get(kind)
  if (billing) return billingHero(r, billing.state, billing.tone ?? 'neutral')
  const media = kind.match(/^(video|audio)_([a-z]+)$/)
  const action = media && MEDIA_ACTIONS.get(media[2])
  if (media && action) return mediaHero(r, media[1] as 'video' | 'audio', action)
  return undefined
}

// The hero a well-known event's own properties earn, and the properties it draws. Each kind reads the fields its schema
// gives it, so an `amount` on an event Pug has no schema for (which could count anything) stays a plain row.
export const propertyHero = (
  kind: string,
  customProperties: JsonObject | undefined,
  autoProperties: JsonObject | undefined,
) => {
  const canonical = resolveKind(kind)
  // These are about a page, which their cell shortens to a path: the card shows it whole.
  if (canonical === 'page_view' || canonical === CRAWLER_REQUEST_EVENT) {
    const hero = pageHero(autoProperties)
    return hero && { hero, keys: [] }
  }
  const r = reader(customProperties)
  const hero = heroFor(canonical, r, autoProperties)
  return hero && { hero, keys: r.keys }
}
