import type { JsonObject } from '@bufbuild/protobuf'
import { protoCamelCase } from '@bufbuild/protobuf/reflect'
import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { declaredDeviceOf, platformOf } from '@/lib/auto-properties'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { formatDuration } from '@/lib/duration'
import { resolveKind } from '@/lib/event-aliases'
import { formatMoney } from '@/lib/format'
import { formatCount, formatDecimal, formatSpan } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { structGet, structToEntries } from '@/lib/struct'
import { withProtoNames } from '@/lib/well-known-events'
import { INTEGRATIONS, METHODS, PAYMENT_METHODS, STORES } from './brand-names'
import { type EventFamily, familyOf } from './families'

// The top of an event's hover card: what it is about, drawn for its kind. The event card leads with the page it
// happened on. The Properties card leads with what a well-known event's own fields say, each kind in its own shape:
// a receipt for a purchase, a ticket for a coupon, a search box for a search, where on the page a click landed. What a
// hero draws is left out of the rows under it.

// Where a click landed, as fractions of the window, and the window's shape (width over height).
type Spot = { left: number; top: number; aspect: number }

export type Tone = 'neutral' | 'caution' | 'negative'
// The device an app's drawings are framed in. A plain screen is for an event that doesn't say which.
export type DeviceKind = 'phone' | 'tv' | 'desktop' | 'screen'
export type AppState = 'open' | 'close' | 'background' | 'foreground'
type MediaAction = 'start' | 'play' | 'pause' | 'seek' | 'end'
type MessageAction = 'sent' | 'received' | 'failed' | 'read' | 'deleted' | 'edited' | 'pinned' | 'unpinned'
type MessageShape = 'text' | 'image' | 'video' | 'audio' | 'file' | 'system'
type ConversationAction = 'created' | 'joined' | 'left' | 'deleted' | 'archived' | 'unarchived'
export type AccountAction = 'signup' | 'signin' | 'signout' | 'verified' | 'reset-requested' | 'reset-done'

// How an assistant's call of a tool ended. Where the tool asked the person first, they can have said no (`declined`) or
// closed the question (`canceled`).
export type McpOutcome = 'done' | 'failed' | 'declined' | 'canceled'

export type CardHero =
  // `device` is what a page view's own page is drawn on. The page the other card leads with, which only says where an
  // event came from, has none, like the app an app event came from.
  | { type: 'page'; title?: string; scheme?: string; host?: string; path?: string; device?: DeviceKind }
  | { type: 'screen'; name: string; detail?: string; device: DeviceKind }
  | { type: 'app-state'; state: AppState; device: DeviceKind; name?: string; version?: string; build?: string }
  // `id` is the app's package, and `maker` the device's manufacturer.
  | {
      type: 'app'
      device: DeviceKind
      name?: string
      id?: string
      version?: string
      build?: string
      maker?: string
    }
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
  // `sent` marks a label Pug has no word for, shown as the event sent it.
  | {
      type: 'error'
      tone: Tone
      label: string
      sent?: boolean
      handled?: boolean
      code?: string
      message?: string
      frame?: string
    }
  | {
      type: 'notification'
      state: 'received' | 'clicked' | 'dismissed'
      channel?: string
      sent?: boolean
      campaign?: string
    }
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
  // `noun` is a kind of message with no drawing, with its article ("a poll"). A `place` is one the schema documents
  // (`dm`, `group`, `channel`, `broadcast`), or the customer's own with its article ("a support room").
  | {
      type: 'message'
      action: MessageAction
      shape?: MessageShape
      noun?: string
      place?: string
      thread?: 'start' | 'reply' | 'in'
      characters?: number
      attachments?: number
      reason?: string
    }
  | { type: 'reaction'; removed: boolean; reaction: string }
  | { type: 'typing'; stopped: boolean; place: string }
  | { type: 'conversation'; action: ConversationAction; place?: string; people?: number; reason?: string }
  | { type: 'member'; change: 'added'; role: string }
  | { type: 'member'; change: 'removed'; reason: string }
  | { type: 'member'; change: 'role'; scope: 'chat' | 'workspace'; previous?: string; role: string }
  | { type: 'member'; change: 'muted'; until?: string }
  | {
      type: 'call'
      action: 'started' | 'joined' | 'left'
      medium?: 'audio' | 'video' | 'screen'
      label?: string
      duration?: string
    }
  // `user` is the blocked user's id.
  | { type: 'blocked'; user?: string }
  | { type: 'recording' }
  | { type: 'file'; direction: 'up' | 'down'; name?: string; format?: string; size?: string; attachment: boolean }
  | { type: 'export'; done: boolean; name?: string; size?: string }
  | { type: 'account'; action: AccountAction; method?: string }
  // `content` is what was shared, with its article ("an article"), and `method` how: a name, or `sms` or `copy_link`.
  | { type: 'share'; content?: string; method?: string }
  | {
      type: 'workspace'
      action: 'created' | 'joined' | 'deleted' | 'setting'
      name?: string
      role?: string
      reason?: string
      setting?: string
    }
  | { type: 'invite'; accepted: boolean; email?: string; role?: string }
  | { type: 'integration'; connected: boolean; name: string; reason?: string }
  | { type: 'api-key'; revoked: boolean; name?: string; scope?: string; reason?: string }
  | { type: 'mfa'; enabled: boolean; method: string; sent?: boolean }
  | { type: 'payment-method'; removed: boolean; method: string }
  | {
      type: 'ticket'
      resolved: boolean
      category?: string
      priority?: string
      level?: number
      tone?: Tone
      resolution?: string
    }
  | { type: 'support-chat'; topic: string }
  | { type: 'survey'; done: boolean; name: string; questions?: number }
  | { type: 'feature'; name: string; id?: string }
  | { type: 'ad-spend'; cost: string; campaign?: string; shown?: number; clicks?: number }
  | { type: 'ad'; device: DeviceKind; earned?: string; format?: string; placement?: string }
  // `client` is the assistant, by the name it gives itself.
  | { type: 'mcp-tool'; name: string; outcome: McpOutcome; took?: string; error?: string; client?: string }
  | { type: 'mcp-tools'; count: number; client?: string }
  | { type: 'mcp-resource'; name: string; failed: boolean; took?: string; error?: string; client?: string }
  | { type: 'mcp-prompt'; name: string; client?: string }
  | { type: 'mcp-question'; tool?: string; client?: string }
  // A well-known kind whose own drawing the event didn't send enough for: the kind in words, beside its family's icon.
  | { type: 'family'; family: EventFamily; name: string }

// --- Reading properties -----------------------------------------------------

const numberOf = (value: string | undefined) => {
  if (value === undefined || value.trim() === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

// A position in a list: the schemas count from zero.
const indexOf = (n: number | undefined) => (n !== undefined && Number.isInteger(n) && n >= 0 ? n : undefined)

const clamp = (n: number) => Math.min(1, Math.max(0, n))

// Reads an event's properties for a hero by their proto names, whichever spelling they came under, and notes each one
// drawn under the keys it came with, so the card's rows can leave it out.
const reader = (kind: string, customProperties: JsonObject | undefined) => {
  const { props, sentKey } = withProtoNames(kind, customProperties)
  const values = new Map(structToEntries(props))
  const sent = new Set(structToEntries(customProperties).map(([key]) => key))
  // A drawing can read a key its kind's schema lacks, such as a failed refund's `plan_name`. A customer on a camelCase
  // SDK sends that one camelCased too, by the rule that names every field's JSON spelling, and where both spellings
  // arrive the camelCase one wins, as it does for a schema's own fields.
  const fields = { get: (key: string) => values.get(protoCamelCase(key)) ?? values.get(key) }
  const keys: string[] = []
  // Both spellings of a drawn field are the one property, so neither stays a row.
  const note = (key: string) => {
    for (const spelling of new Set([sentKey(key), protoCamelCase(key), key])) {
      if (sent.has(spelling)) keys.push(spelling)
    }
  }
  const take = (key: string) => {
    const value = fields.get(key)
    if (!value) return undefined
    note(key)
    return value
  }
  // A number is drawn only when it is one; anything else stays a row.
  const takeNumber = (key: string) => {
    const n = numberOf(fields.get(key))
    if (n !== undefined) note(key)
    return n
  }
  const peekNumber = (key: string) => numberOf(fields.get(key))
  // A count or a position: a whole number from zero, as the schemas validate them.
  const takeCount = (key: string) => {
    const n = indexOf(numberOf(fields.get(key)))
    if (n !== undefined) note(key)
    return n
  }
  return { fields, keys, take, takeNumber, peekNumber, takeCount }
}

type Reader = ReturnType<typeof reader>

// A code read as lower-case words: `changed_mind` reads "changed mind". A value with spaces is someone's own wording,
// so it stays as written.
const wordsOf = (value: string) => (/\s/.test(value) ? value.trim() : value.replace(/[_-]+/g, ' ').trim().toLowerCase())

// A code read as words, the first one capitalised: `changed_mind` reads "Changed mind".
const humanize = (value: string) => {
  const words = wordsOf(value)
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const withArticle = (words: string) => (/^[aeiou]/i.test(words) ? t`an ${words}` : t`a ${words}`)

// Pug's word for a code, else `value`, what the event sent, as words.
const wordFor = (names: ReadonlyMap<string, MessageDescriptor>, code: string, value = code) => {
  const name = names.get(code.toLowerCase())
  return name ? { word: i18n._(name) } : { word: humanize(value), sent: true }
}

const BYTE_UNITS = [
  (size: string) => t`${size} B`,
  (size: string) => t`${size} KB`,
  (size: string) => t`${size} MB`,
  (size: string) => t`${size} GB`,
  (size: string) => t`${size} TB`,
]

// A size at the scale it reads best, in thousands as file browsers count them: one decimal under ten, whole numbers
// past it.
const formatBytes = (bytes: number) => {
  let size = bytes
  let unit = 0
  while (unit < BYTE_UNITS.length - 1 && Math.round(size * 10) / 10 >= 1000) {
    size /= 1000
    unit += 1
  }
  const shown = unit === 0 || size >= 10 ? Math.round(size) : Math.round(size * 10) / 10
  return BYTE_UNITS[unit](formatCount(shown))
}

const SPANS: [number, string][] = [
  [604800, 'week'],
  [86400, 'day'],
  [3600, 'hour'],
  [60, 'minute'],
  [1, 'second'],
]

// A length of time in the largest unit it fills exactly: 28800 seconds is "8 hours", 5400 is "90 minutes".
const lengthOf = (seconds: number) => {
  const whole = Math.round(seconds)
  const [size, unit] = SPANS.find(([size]) => whole >= size && whole % size === 0) ?? SPANS[SPANS.length - 1]
  return formatSpan(whole / size, unit)
}

const paymentName = (value: string) => PAYMENT_METHODS.get(value.toLowerCase()) ?? humanize(value)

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

// --- Pages and screens ------------------------------------------------------

// A scheme and its slashes. A bare colon is no scheme: a screen can be called `Settings: Privacy`.
const SCHEME = /^[a-z][a-z\d+.-]*:\/\//i

// An address's scheme, and the rest of it without the slash after a bare host. An app's root route (`/`) has no host,
// so its slash stays.
const schemeAndRest = (url: string) => {
  const scheme = url.match(SCHEME)?.[0] ?? ''
  return { scheme, rest: url.slice(scheme.length).replace(/^([^/?#]+)\/$/, '$1') }
}

// An address as a card shows it, scheme and all: the scheme is what tells a web page from a deep link (`pugtv://`).
export const cardUrl = (url: string) => {
  const { scheme, rest } = schemeAndRest(url)
  return scheme + rest
}

// A page's address names its scheme, as the browser SDK's `window.location.href` always does: a web app in a shell
// has its own (`capacitor://`, `file://`, `tauri://`). The app SDKs send the screen an app is on as `$url` too
// (Android its name, Flutter its route), and that names none.
export const isAddress = (url: string) => SCHEME.test(url)

// The host leads an address bar; its scheme comes before it and the rest of the address after it, both quieter.
const splitUrl = (url: string) => {
  const { scheme, rest } = schemeAndRest(url)
  const cut = rest.search(/[/?#]/)
  const host = cut === -1 ? rest : rest.slice(0, cut)
  return {
    ...(scheme ? { scheme } : {}),
    ...(host ? { host } : {}),
    ...(cut === -1 ? {} : { path: rest.slice(cut) }),
  }
}

export const pageHero = (autoProperties: JsonObject | undefined) => {
  const url = structGet(autoProperties, '$url')
  const title = structGet(autoProperties, '$pageTitle')
  if (!url && !title) return undefined
  return { type: 'page' as const, title: title || undefined, ...(url ? splitUrl(url) : {}) }
}

const DESKTOP_PLATFORMS = new Set(['macos', 'windows', 'linux'])

// The device an app ran on: the one its SDK declared, else the one its platform implies. Android alone implies none,
// since it runs TVs as well as phones: React Native never declares one, nor Flutter before 0.0.4.
export const deviceKindOf = (autoProperties: JsonObject | undefined): DeviceKind => {
  const declared = declaredDeviceOf(autoProperties)
  if (declared === 'mobile') return 'phone'
  if (declared) return declared
  const platform = platformOf(autoProperties)?.trim().toLowerCase() ?? ''
  if (DESKTOP_PLATFORMS.has(platform)) return 'desktop'
  if (platform === 'ios') return 'phone'
  return 'screen'
}

const screenHero = (r: Reader, autoProperties: JsonObject | undefined) => {
  const name = r.take('screen_name')
  if (!name) return undefined
  return { type: 'screen' as const, name, detail: r.take('screen_class'), device: deviceKindOf(autoProperties) }
}

// --- Shopping ---------------------------------------------------------------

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
    payment: payment && paymentName(payment),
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

// --- Finding things ---------------------------------------------------------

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

// --- Media ------------------------------------------------------------------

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

// --- Scroll depth -----------------------------------------------------------

const depthHero = (r: Reader) => {
  const percent = r.takeNumber('percent')
  if (percent === undefined) return undefined
  const scrolled = r.takeNumber('scroll_y')
  const pixels = scrolled === undefined ? undefined : formatCount(scrolled)
  return {
    type: 'depth' as const,
    percent: Math.round(clamp(percent / 100) * 100),
    pixels: pixels && t`${pixels} px`,
  }
}

// --- Clicks -----------------------------------------------------------------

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

// --- Forms ------------------------------------------------------------------

const formHero = (r: Reader, stage: 'start' | 'submit') => {
  const name = r.take('form_name') ?? r.take('form_id')
  if (!name) return undefined
  return { type: 'form' as const, stage, name, action: stage === 'submit' ? r.take('action') : undefined }
}

// --- Errors -----------------------------------------------------------------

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
    ...(severity ? { label: humanize(severity), sent: true } : { label: t`Error` }),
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
  return { type: 'error' as const, tone: 'negative' as const, label: t`Crash`, code, message }
}

// --- Messages and feedback --------------------------------------------------

const NOTIFICATION_STATES = new Map<string, 'received' | 'clicked' | 'dismissed'>([
  ['notification_received', 'received'],
  ['notification_clicked', 'clicked'],
  ['notification_dismissed', 'dismissed'],
])

const CHANNELS = new Map([
  ['push', msg`Push notification`],
  ['email', msg({ message: 'Email', context: 'a message someone was sent' })],
  ['in_app', msg`In-app message`],
  ['sms', msg`Text message`],
])

const notificationHero = (r: Reader, state: 'received' | 'clicked' | 'dismissed') => {
  const type = r.take('notification_type')
  const campaign = r.take('campaign_id')
  if (!type && !campaign) return undefined
  const channel = type ? wordFor(CHANNELS, type.replace(/[-\s]/g, '_'), type) : undefined
  return { type: 'notification' as const, state, channel: channel?.word, sent: channel?.sent, campaign }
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

// --- Apps and billing -------------------------------------------------------

// The app an event came from, as its System properties name it, noting each one read under its key so the card's rows
// can leave it out. A device drawn from the platform leaves that on the row, so only a declared one is noted.
const appReader = (autoProperties: JsonObject | undefined) => {
  const keys: string[] = []
  const take = (key: string) => {
    const value = structGet(autoProperties, key)?.trim()
    if (!value) return undefined
    keys.push(key)
    return value
  }
  const app = {
    device: deviceKindOf(autoProperties),
    name: take('$appName'),
    // The seed's mobile sessions spell it the old way.
    version: take('$appVersion') ?? take('$app_version'),
    build: take('$appBuild'),
  }
  if (declaredDeviceOf(autoProperties)) keys.push('$deviceType')
  return { app, keys, take }
}

// The kinds an app's lifecycle sends, under any spelling `resolveKind` folds.
const APP_STATES = new Map<string, AppState>([
  ['app_open', 'open'],
  ['app_close', 'close'],
  ['app_backgrounded', 'background'],
  ['app_foregrounded', 'foreground'],
])

export const appStateOf = (kind: string) => APP_STATES.get(resolveKind(kind))

// A lifecycle event is about the app itself, which only its System properties name: the drawing shows its name,
// version, build and device.
export const appStateHero = (state: AppState, autoProperties: JsonObject | undefined) => {
  const { app, keys } = appReader(autoProperties)
  return { hero: { type: 'app-state' as const, state, ...app }, keys }
}

// What an app event came from, as the page is for a web one: the app, its package, its build and the device it ran on.
// An app known only by its version has nothing to lead with.
export const appHero = (autoProperties: JsonObject | undefined) => {
  const { app, keys, take } = appReader(autoProperties)
  const id = take('$appPackage')
  if (!app.name && !id) return undefined
  return { hero: { type: 'app' as const, ...app, id, maker: take('$deviceManufacturer') }, keys }
}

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

const BILLING = new Map<string, { state: MessageDescriptor; tone?: Tone }>([
  ['trial_started', { state: msg`Trial started` }],
  ['trial_converted', { state: msg`Trial converted` }],
  ['subscription_started', { state: msg`Subscribed` }],
  ['subscription_renewed', { state: msg`Renewed` }],
  ['subscription_changed', { state: msg`Changed plan` }],
  ['subscription_resumed', { state: msg`Resumed` }],
  ['subscription_paused', { state: msg`Paused`, tone: 'caution' }],
  ['subscription_trial_will_end', { state: msg`Trial ends soon`, tone: 'caution' }],
  ['subscription_canceled', { state: msg`Canceled`, tone: 'negative' }],
  ['invoice_paid', { state: msg`Invoice paid` }],
  ['payment_succeeded', { state: msg`Payment succeeded` }],
  ['invoice_failed', { state: msg`Invoice failed`, tone: 'negative' }],
  ['payment_failed', { state: msg`Payment failed`, tone: 'negative' }],
  ['refund_failed', { state: msg`Refund failed`, tone: 'negative' }],
])

const billingHero = (r: Reader, state: string, tone: Tone) => {
  // A plan reads by its name where the event sends one, and by its id where it doesn't.
  const plan = r.take('plan_name') ?? r.take('new_plan_name') ?? r.take('new_plan_id') ?? r.take('plan_id')
  // A change is drawn as an arrow from one plan to the other, so the plan left needs one taken to point at.
  const previous = plan ? (r.take('previous_plan_name') ?? r.take('previous_plan_id')) : undefined
  const money = moneyOf(r, 'amount')
  if (!plan && !money) return undefined
  const reason = r.take('reason')
  return { type: 'billing' as const, state, tone, plan, previous, money, reason: reason && humanize(reason) }
}

// --- Chat -------------------------------------------------------------------
// The schema documents the usual values of its free-form types: conversations are dm, group, channel or broadcast;
// messages text, image, video, audio, file or system; calls audio, video or screen_share. Ids name nothing a person
// can read, so they stay rows.

const MESSAGE_ACTIONS = new Map<string, MessageAction>([
  ['chat_message_sent', 'sent'],
  ['chat_message_received', 'received'],
  ['chat_message_failed', 'failed'],
  ['chat_message_read', 'read'],
  ['chat_message_deleted', 'deleted'],
  ['chat_message_edited', 'edited'],
  ['chat_message_pinned', 'pinned'],
  ['chat_message_unpinned', 'unpinned'],
])

const MESSAGE_SHAPES = new Set<string>(['text', 'image', 'video', 'audio', 'file', 'system'])
const PLACES = new Set(['dm', 'group', 'channel', 'broadcast'])

const CONVERSATION_ACTIONS = new Map<string, ConversationAction>([
  ['chat_created', 'created'],
  ['chat_joined', 'joined'],
  ['chat_left', 'left'],
  ['chat_deleted', 'deleted'],
  ['chat_archived', 'archived'],
  ['chat_unarchived', 'unarchived'],
])

const CALL_MEDIA = new Map<string, 'audio' | 'video' | 'screen'>([
  ['audio', 'audio'],
  ['video', 'video'],
  ['screen_share', 'screen'],
])

const placeOf = (r: Reader) => {
  const type = r.take('conversation_type')
  if (!type) return undefined
  const code = type.trim().toLowerCase()
  return PLACES.has(code) ? code : withArticle(wordsOf(type))
}

// A threaded message carries its thread. A reply also carries the message it answers, and the one that starts the
// thread carries none, but only a sent or received message's schema has that field: the rest are just in a thread.
const threadOf = (r: Reader, knowsParent: boolean) => {
  if (!r.fields.get('thread_id')) return undefined
  if (!knowsParent) return 'in' as const
  return r.fields.get('parent_message_id') ? ('reply' as const) : ('start' as const)
}

const messageHero = (r: Reader, action: MessageAction) => {
  const place = placeOf(r)
  const kind = r.take('message_type')
  const characters = r.takeCount('character_count')
  const attachments = r.takeCount('attachment_count')
  const reason = r.take('reason')
  const thread = threadOf(r, action === 'sent' || action === 'received')
  if (!place && !kind && characters === undefined && attachments === undefined && !reason && !thread) return undefined
  const code = kind?.toLowerCase()
  const shape = code && MESSAGE_SHAPES.has(code) ? (code as MessageShape) : undefined
  return {
    type: 'message' as const,
    action,
    shape,
    noun: kind && !shape ? withArticle(wordsOf(kind)) : undefined,
    place,
    thread,
    characters,
    attachments,
    reason: reason && humanize(reason),
  }
}

const reactionHero = (r: Reader, removed: boolean) => {
  const reaction = r.take('reaction')
  return reaction ? { type: 'reaction' as const, removed, reaction } : undefined
}

// Typing says nothing but where it happened, so a place is what it needs.
const typingHero = (r: Reader, stopped: boolean) => {
  const place = placeOf(r)
  return place ? { type: 'typing' as const, stopped, place } : undefined
}

const conversationHero = (r: Reader, action: ConversationAction) => {
  const place = placeOf(r)
  const people = r.takeCount('participant_count')
  const reason = r.take('reason')
  if (!place && people === undefined && !reason) return undefined
  return { type: 'conversation' as const, action, place, people, reason: reason && humanize(reason) }
}

const roleOf = (r: Reader, key: string) => {
  const role = r.take(key)
  return role && humanize(role)
}

const memberAddedHero = (r: Reader) => {
  const role = roleOf(r, 'role')
  return role ? { type: 'member' as const, change: 'added' as const, role } : undefined
}

const memberRemovedHero = (r: Reader) => {
  const reason = r.take('reason')
  return reason ? { type: 'member' as const, change: 'removed' as const, reason: humanize(reason) } : undefined
}

const roleChangedHero = (r: Reader, scope: 'chat' | 'workspace') => {
  const role = roleOf(r, 'new_role')
  if (!role) return undefined
  return { type: 'member' as const, change: 'role' as const, scope, previous: roleOf(r, 'previous_role'), role }
}

// The schema leaves a mute's duration out when it lasts until someone lifts it, so a mute always has something to say.
const mutedHero = (r: Reader) => {
  const seconds = secondsOf(r.fields.get('mute_duration'))
  if (seconds !== undefined) r.take('mute_duration')
  const until = seconds === undefined ? undefined : lengthOf(seconds)
  return { type: 'member' as const, change: 'muted' as const, until }
}

const callHero = (r: Reader, action: 'started' | 'joined' | 'left') => {
  const type = r.take('call_type')
  const seconds = action === 'left' ? secondsOf(r.fields.get('duration')) : undefined
  if (seconds !== undefined) r.take('duration')
  if (!type && seconds === undefined) return undefined
  const medium = type ? CALL_MEDIA.get(type.toLowerCase()) : undefined
  return {
    type: 'call' as const,
    action,
    medium,
    label: type && !medium ? humanize(type) : undefined,
    duration: seconds === undefined ? undefined : formatClock(seconds),
  }
}

// A block draws even when its id arrives empty: blocking someone is the whole event.
const blockedHero = (r: Reader) => ({ type: 'blocked' as const, user: r.take('user_id') })

// --- Files and exports ------------------------------------------------------

const SHORT_FORMAT = /^[a-z][a-z0-9]{0,4}$/i

const MIME_FAMILIES = new Map([
  ['image', msg`Image`],
  ['video', msg`Video`],
  ['audio', msg`Audio`],
  ['text', msg`Text`],
])

// A file's format as people name it: its extension, else the type it came with. A MIME type gives its subtype when
// that is short (`image/png` is PNG), else its family; an application's long subtype is just a file.
const formatOf = (name: string | undefined, type: string | undefined) => {
  const extension = name?.match(/\.([a-z][a-z0-9]{0,4})$/i)?.[1]
  if (extension) return extension.toUpperCase()
  if (!type) return undefined
  const bare = type.trim().replace(/^\./, '')
  if (SHORT_FORMAT.test(bare)) return bare.toUpperCase()
  const mime = bare.toLowerCase().match(/^([a-z]+)\/(?:x-)?([^;\s]+)/)
  if (!mime) return humanize(type)
  if (SHORT_FORMAT.test(mime[2])) return mime[2].toUpperCase()
  return i18n._(MIME_FAMILIES.get(mime[1]) ?? msg`File`)
}

const sizeOf = (r: Reader) => {
  const bytes = r.takeCount('size_bytes')
  return bytes === undefined ? undefined : formatBytes(bytes)
}

const fileHero = (r: Reader, direction: 'up' | 'down') => {
  const name = r.take('file_name')
  const format = formatOf(name, r.take('file_type'))
  const size = sizeOf(r)
  if (!name && !format && !size) return undefined
  return { type: 'file' as const, direction, name, format, size, attachment: false }
}

// A chat attachment has no name, only the kind of thing it is.
const attachmentHero = (r: Reader, direction: 'up' | 'down') => {
  const kind = r.take('attachment_type')
  const size = sizeOf(r)
  if (!kind && !size) return undefined
  return { type: 'file' as const, direction, format: kind && humanize(kind), size, attachment: true }
}

const exportHero = (r: Reader, done: boolean) => {
  const kind = r.take('export_type')?.trim()
  const size = done ? sizeOf(r) : undefined
  if (!kind && !size) return undefined
  const format = kind && SHORT_FORMAT.test(kind) && kind.toUpperCase()
  const name = format ? t`${format} export` : kind && humanize(kind)
  return { type: 'export' as const, done, name, size }
}

// --- Accounts and sharing ---------------------------------------------------

// The account kinds carry no fields, so each draws from its kind alone.
const ACCOUNT_ACTIONS = new Map<string, AccountAction>([
  ['signup', 'signup'],
  ['signin', 'signin'],
  ['signout', 'signout'],
  ['email_verified', 'verified'],
  ['password_reset_requested', 'reset-requested'],
  ['password_reset_completed', 'reset-done'],
])

// The methods whose note is a sentence of its own, marked whole where it is drawn.
const WORDED_METHODS = new Set(['sms', 'copy_link'])

// A method in the note's words. Firebase names a provider by its domain (`google.com`), and a value with a capital
// letter is someone's own spelling (`Reddit`), so it stays as written.
const methodName = (value: string) => {
  const code = value
    .trim()
    .toLowerCase()
    .replace(/\.com$/, '')
  if (WORDED_METHODS.has(code)) return code
  const known = METHODS.get(code)
  if (known) return known
  return /[A-Z]/.test(value) ? value.trim() : wordsOf(value)
}

// Only signing up and signing in say how; a method on anything else stays a row.
const accountHero = (r: Reader, action: AccountAction) => {
  const method = action === 'signup' || action === 'signin' ? r.take('method') : undefined
  return { type: 'account' as const, action, method: method && methodName(method) }
}

// What was shared and how. The item's id stays a row.
const shareHero = (r: Reader) => {
  const content = r.take('content_type')
  const method = r.take('method')
  return {
    type: 'share' as const,
    content: content && withArticle(wordsOf(content)),
    method: method && methodName(method),
  }
}

// --- Workspaces and access --------------------------------------------------

// The schema's usual methods: totp, sms, email, webauthn and backup_codes.
const MFA_METHODS = new Map([
  ['totp', msg`Authenticator app`],
  ['sms', msg`Text message`],
  ['email', msg`Email`],
  ['webauthn', msg`Security key`],
  ['backup_codes', msg`Backup codes`],
])

const workspaceCreatedHero = (r: Reader) => {
  const name = r.take('workspace_name')
  return name ? { type: 'workspace' as const, action: 'created' as const, name } : undefined
}

const workspaceJoinedHero = (r: Reader) => {
  const role = roleOf(r, 'role')
  return role ? { type: 'workspace' as const, action: 'joined' as const, role } : undefined
}

const workspaceDeletedHero = (r: Reader) => {
  const reason = r.take('reason')
  return reason ? { type: 'workspace' as const, action: 'deleted' as const, reason: humanize(reason) } : undefined
}

const settingHero = (r: Reader) => {
  const setting = r.take('setting')
  return setting ? { type: 'workspace' as const, action: 'setting' as const, setting: humanize(setting) } : undefined
}

const inviteHero = (r: Reader, accepted: boolean) => {
  const email = r.take('invitee_email')
  const role = roleOf(r, 'role')
  if (!email && !role) return undefined
  return { type: 'invite' as const, accepted, email, role }
}

const integrationHero = (r: Reader, connected: boolean) => {
  const kind = r.take('integration_type')
  if (!kind) return undefined
  const reason = connected ? undefined : r.take('reason')
  const name = INTEGRATIONS.get(kind.toLowerCase()) ?? humanize(kind)
  return { type: 'integration' as const, connected, name, reason: reason && humanize(reason) }
}

const apiKeyHero = (r: Reader, revoked: boolean) => {
  const name = r.take('name')
  const scope = revoked ? undefined : r.take('scope')
  const reason = revoked ? r.take('reason') : undefined
  if (!name && !scope && !reason) return undefined
  return {
    type: 'api-key' as const,
    revoked,
    name,
    scope: scope && humanize(scope),
    reason: reason && humanize(reason),
  }
}

const mfaHero = (r: Reader, enabled: boolean) => {
  const method = r.take('method')
  if (!method) return undefined
  const { word, sent } = wordFor(MFA_METHODS, method)
  return { type: 'mfa' as const, enabled, method: word, sent }
}

const paymentMethodHero = (r: Reader, removed: boolean) => {
  const method = r.take('payment_method_type')
  return method ? { type: 'payment-method' as const, removed, method: paymentName(method) } : undefined
}

// --- Support, surveys and features ------------------------------------------

// How heavy a ticket's priority is, on four steps, and the tone of the top two.
const PRIORITIES = new Map<string, { level: number; tone: Tone }>([
  ['low', { level: 1, tone: 'neutral' }],
  ['normal', { level: 2, tone: 'neutral' }],
  ['medium', { level: 2, tone: 'neutral' }],
  ['high', { level: 3, tone: 'caution' }],
  ['urgent', { level: 4, tone: 'negative' }],
  ['critical', { level: 4, tone: 'negative' }],
  ['p0', { level: 4, tone: 'negative' }],
  ['p1', { level: 3, tone: 'caution' }],
  ['p2', { level: 2, tone: 'neutral' }],
  ['p3', { level: 1, tone: 'neutral' }],
  ['p4', { level: 1, tone: 'neutral' }],
])

const ticketHero = (r: Reader) => {
  const category = r.take('category')
  const priority = r.take('priority')
  if (!category && !priority) return undefined
  const weight = priority ? PRIORITIES.get(priority.toLowerCase()) : undefined
  return {
    type: 'ticket' as const,
    resolved: false,
    category: category && humanize(category),
    priority: priority && (/^p\d$/i.test(priority) ? priority.toUpperCase() : humanize(priority)),
    level: weight?.level,
    tone: weight?.tone,
  }
}

const resolvedHero = (r: Reader) => {
  const resolution = r.take('resolution')
  return resolution ? { type: 'ticket' as const, resolved: true, resolution } : undefined
}

const supportChatHero = (r: Reader) => {
  const topic = r.take('topic')
  return topic ? { type: 'support-chat' as const, topic } : undefined
}

// A survey's id is chosen by whoever wrote the survey, so it names it, as a form's does.
const surveyHero = (r: Reader, done: boolean) => {
  const name = r.take('survey_id')
  if (!name) return undefined
  return { type: 'survey' as const, done, name, questions: done ? r.takeCount('question_count') : undefined }
}

const featureHero = (r: Reader) => {
  const id = r.take('feature_id')
  const named = r.take('feature_name')
  const name = named ?? id
  return name ? { type: 'feature' as const, name, id: named ? id : undefined } : undefined
}

// --- Ads --------------------------------------------------------------------

const adSpendHero = (r: Reader) => {
  const cost = moneyOf(r, 'amount')
  if (!cost) return undefined
  return {
    type: 'ad-spend' as const,
    cost,
    campaign: r.take('campaign'),
    shown: r.takeCount('impressions'),
    clicks: r.takeCount('clicks'),
  }
}

const adHero = (r: Reader, autoProperties: JsonObject | undefined) => {
  const earned = moneyOf(r, 'amount')
  const format = r.take('format')
  const placement = r.take('placement')
  if (!earned && !format && !placement) return undefined
  return { type: 'ad' as const, device: deviceKindOf(autoProperties), earned, format, placement }
}

// --- AI assistants ----------------------------------------------------------

// The assistant by the name and version it gives itself. A version alone names nobody, so it stays a row.
const assistantOf = (r: Reader) => {
  const name = r.take('client_name')
  const version = name && r.take('client_version')
  return version ? `${name} ${version}` : name
}

// How long a call took. Most take less than a second, so this is finer than the clock of a video or a chat call.
const tookOf = (r: Reader) => {
  const sent = secondsOf(r.fields.get('duration'))
  if (sent === undefined) return undefined
  r.take('duration')
  if (sent < 0.001) return t`< 1ms`
  const ms = Math.round(sent * 1000)
  if (ms < 1000) return t`${ms}ms`
  // Rounded first, so 59.96 seconds is a minute and not 60s.
  if (Math.round(sent * 10) >= 600) return formatDuration(Math.round(sent) * 1000)
  const seconds = formatDecimal(sent, 1)
  return t`${seconds}s`
}

// Whether a call failed. A sender that only names the kind of error means that it did.
const failedOf = (r: Reader) => {
  const sent = r.fields.get('is_error')
  if (sent !== 'true' && sent !== 'false') return Boolean(r.fields.get('error_type'))
  r.take('is_error')
  return sent === 'true'
}

// What came of a call. The kind of error is only worth its line beside a failure.
const resultOf = (r: Reader) => {
  const failed = failedOf(r)
  return { failed, took: tookOf(r), error: failed ? r.take('error_type') : undefined, client: assistantOf(r) }
}

const REFUSALS = new Map<string, McpOutcome>([
  ['decline', 'declined'],
  ['cancel', 'canceled'],
])

const mcpToolHero = (r: Reader) => {
  const name = r.take('tool_name')
  if (!name) return undefined
  const type = 'mcp-tool' as const
  const refusal = REFUSALS.get(r.fields.get('user_action') ?? '')
  if (refusal) {
    r.take('user_action')
    return { type, name, outcome: refusal, client: assistantOf(r) }
  }
  const { failed, ...result } = resultOf(r)
  const outcome: McpOutcome = failed ? 'failed' : 'done'
  return { type, name, outcome, ...result }
}

const mcpResourceHero = (r: Reader) => {
  const name = r.take('resource_name')
  return name ? { type: 'mcp-resource' as const, name, ...resultOf(r) } : undefined
}

const mcpToolsHero = (r: Reader) => {
  const count = r.takeCount('tool_count')
  return count === undefined ? undefined : { type: 'mcp-tools' as const, count, client: assistantOf(r) }
}

const mcpPromptHero = (r: Reader) => {
  const name = r.take('prompt_name')
  return name ? { type: 'mcp-prompt' as const, name, client: assistantOf(r) } : undefined
}

// A prompt or a resource can ask as well, and then there is no tool to name.
const mcpQuestionHero = (r: Reader) => ({
  type: 'mcp-question' as const,
  tool: r.take('tool_name'),
  client: assistantOf(r),
})

// --- Properties card --------------------------------------------------------

const heroFor = (kind: string, r: Reader, autoProperties: JsonObject | undefined): CardHero | undefined => {
  const state = appStateOf(kind)
  if (state) return appStateHero(state, autoProperties).hero
  switch (kind) {
    case 'screen_view':
      return screenHero(r, autoProperties)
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
    case 'chat_reaction_added':
      return reactionHero(r, false)
    case 'chat_reaction_removed':
      return reactionHero(r, true)
    case 'chat_typing_started':
      return typingHero(r, false)
    case 'chat_typing_stopped':
      return typingHero(r, true)
    case 'chat_member_added':
      return memberAddedHero(r)
    case 'chat_member_removed':
      return memberRemovedHero(r)
    case 'chat_member_role_changed':
      return roleChangedHero(r, 'chat')
    case 'chat_member_muted':
      return mutedHero(r)
    case 'chat_call_started':
      return callHero(r, 'started')
    case 'chat_call_joined':
      return callHero(r, 'joined')
    case 'chat_call_left':
      return callHero(r, 'left')
    case 'chat_user_blocked':
      return blockedHero(r)
    // Each sends only the call's ids, which stay rows: the kind alone says what happened.
    case 'chat_call_screen_shared':
      return { type: 'call', action: 'started', medium: 'screen' }
    case 'chat_call_recording_started':
      return { type: 'recording' }
    case 'chat_attachment_uploaded':
      return attachmentHero(r, 'up')
    case 'chat_attachment_downloaded':
      return attachmentHero(r, 'down')
    case 'file_uploaded':
      return fileHero(r, 'up')
    case 'file_downloaded':
      return fileHero(r, 'down')
    case 'export_started':
      return exportHero(r, false)
    case 'export_completed':
      return exportHero(r, true)
    case 'workspace_created':
      return workspaceCreatedHero(r)
    case 'workspace_joined':
      return workspaceJoinedHero(r)
    case 'workspace_deleted':
      return workspaceDeletedHero(r)
    case 'workspace_role_changed':
      return roleChangedHero(r, 'workspace')
    case 'workspace_settings_updated':
      return settingHero(r)
    case 'invite_sent':
      return inviteHero(r, false)
    case 'invite_accepted':
      return inviteHero(r, true)
    case 'integration_connected':
      return integrationHero(r, true)
    case 'integration_disconnected':
      return integrationHero(r, false)
    case 'api_key_created':
      return apiKeyHero(r, false)
    case 'api_key_revoked':
      return apiKeyHero(r, true)
    case 'mfa_enabled':
      return mfaHero(r, true)
    case 'mfa_disabled':
      return mfaHero(r, false)
    case 'payment_method_added':
      return paymentMethodHero(r, false)
    case 'payment_method_removed':
      return paymentMethodHero(r, true)
    case 'support_ticket_created':
      return ticketHero(r)
    case 'support_ticket_resolved':
      return resolvedHero(r)
    case 'support_chat_started':
      return supportChatHero(r)
    case 'survey_started':
      return surveyHero(r, false)
    case 'survey_completed':
      return surveyHero(r, true)
    case 'feature_used':
      return featureHero(r)
    case 'share':
      return shareHero(r)
    case 'ad_spend':
      return adSpendHero(r)
    case 'ad_impression':
      return adHero(r, autoProperties)
    case 'mcp_tool_called':
      return mcpToolHero(r)
    case 'mcp_tools_listed':
      return mcpToolsHero(r)
    case 'mcp_resource_read':
      return mcpResourceHero(r)
    case 'mcp_prompt_used':
      return mcpPromptHero(r)
    case 'mcp_user_input_requested':
      return mcpQuestionHero(r)
  }

  const account = ACCOUNT_ACTIONS.get(kind)
  if (account) return accountHero(r, account)
  const message = MESSAGE_ACTIONS.get(kind)
  if (message) return messageHero(r, message)
  const conversation = CONVERSATION_ACTIONS.get(kind)
  if (conversation) return conversationHero(r, conversation)
  const click = CLICK_VARIANTS.get(kind)
  if (click) return clickHero(r, click, autoProperties)
  const notification = NOTIFICATION_STATES.get(kind)
  if (notification) return notificationHero(r, notification)
  const billing = BILLING.get(kind)
  if (billing) return billingHero(r, i18n._(billing.state), billing.tone ?? 'neutral')
  const media = kind.match(/^(video|audio)_([a-z]+)$/)
  const action = media && MEDIA_ACTIONS.get(media[2])
  if (media && action) return mediaHero(r, media[1] as 'video' | 'audio', action)
  return undefined
}

// Initialisms in kind names, which read in capitals.
const INITIALISMS = new Set(['api', 'mcp', 'mfa', 'nps'])

// The picture a well-known event's card falls back on when its own drawing can't use what it sent, named for the kind
// Pug reads it as: `addToCart` reads "Add to cart", and `api_key_created` "API key created".
export const familyHero = (kind: string) => {
  const canonical = resolveKind(kind)
  const family = familyOf(canonical)
  if (!family) return undefined
  const words = canonical.split('_').map(word => (INITIALISMS.has(word) ? word.toUpperCase() : word))
  return { type: 'family' as const, family, name: humanize(words.join(' ')) }
}

// The hero a well-known event's own properties earn, and the properties it draws. Each kind reads the fields its schema
// gives it, so an `amount` on an event Pug has no schema for (which could count anything) stays a plain row.
export const propertyHero = (
  kind: string,
  customProperties: JsonObject | undefined,
  autoProperties: JsonObject | undefined,
) => {
  const canonical = resolveKind(kind)
  // These are about a page, which their cell shortens to a path: the card shows it whole, on a laptop.
  if (canonical === 'page_view' || canonical === CRAWLER_REQUEST_EVENT) {
    const hero = pageHero(autoProperties)
    return hero && { hero: { ...hero, device: 'desktop' as const }, keys: [] }
  }
  const r = reader(canonical, customProperties)
  const hero = heroFor(canonical, r, autoProperties)
  return hero && { hero, keys: r.keys }
}
