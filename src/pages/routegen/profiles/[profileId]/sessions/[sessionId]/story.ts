import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { appHero, appStateOf, type CardHero, deviceKindOf, isAddress } from '@/components/event-cards/heroes'
import { originCard, propertiesCard } from '@/components/event-cards/sections'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { resolveKind } from '@/lib/event-aliases'
import { structGet } from '@/lib/struct'
import { foldSteps, type Step } from './fold'
import { msOf } from './time'

export type WayIn = { channel?: string; source?: string; campaign?: string }

// One page or screen, and what happened there.
export type Chapter = {
  kind: string // the kind of the event that opened it, for its accent
  hero?: CardHero // its header; absent when nothing names a page, a screen or an app
  start: number // ms from the session's first event
  duration?: number // ms to whatever ended it; absent when nothing did
  views: number // the views it stands for, its opener's included
  back: boolean // seen earlier and opened again without a view
  openedAt?: number // a page first opened in a background tab: when its view came
  wayIn?: WayIn // the first chapter's: how the visit arrived
  from?: string // a later chapter's: the outside host a new page load came from
  view?: ActivityEvent // the view that heads it; unset for a background tab's, a return, and a page named without one
  steps: Step[]
  firstStep: number // the number of its first step
}

export type Row =
  | { type: 'chapter'; key: string; number: number; chapter: Chapter }
  | { type: 'site'; key: string; host: string }
  | { type: 'marker'; key: string; at: number; kind: string; hero?: CardHero; event: ActivityEvent }
  // A trip out of the app. `kind` is the close or background that began it, for its accent.
  | {
      type: 'away'
      key: string
      at: number
      kind: string
      duration?: number
      hero?: CardHero
      steps: Step[]
      firstStep: number
    }

// The kinds that say a page or screen is showing.
const VIEWS = new Set(['page_view', 'screen_view', CRAWLER_REQUEST_EVENT])

// Where a `$url` is. Two addresses are one page when their host (`www.` aside) and path match: the query is left out,
// since an app that writes its filters into the address sends a view on every change, and so is a fragment unless it
// is a route (`#/`, `#!/`). The host names the site. A screen name, or an address the parser rejects, is a page of its
// own on no site, and so is an address with no host (`file:///`).
const placeOf = (url: string) => {
  if (!isAddress(url)) return { page: url }
  try {
    const { host, pathname, hash } = new URL(url)
    const site = host.replace(/^www\./, '')
    return { page: site + pathname + (/^#!?\//.test(hash) ? hash : ''), site: site || undefined }
  } catch {
    return { page: url }
  }
}

const textOf = (event: ActivityEvent, key: string) => structGet(event.autoProperties, key) || undefined

const itemOf = (event: ActivityEvent) => {
  const kind = resolveKind(event.kind)
  // A passive event came without them, so the page it names isn't one they were on.
  const url = event.passive ? undefined : textOf(event, '$url')
  const place = url === undefined ? undefined : placeOf(url)
  const view = !event.passive && VIEWS.has(kind)
  return { event, kind, ms: msOf(event), url, page: place?.page, site: place?.site, view }
}

type Item = ReturnType<typeof itemOf>

// Oldest first. Within one millisecond a view goes after what other pages sent and before what its own page sent: a
// single-page app that changes route in a click handler sends the click and the view together, and the click belongs
// to the page it was clicked on, while what the new page sends as it opens belongs to the new page.
const orderOf = (events: ActivityEvent[]) => {
  const items = events.map(itemOf).reverse()
  const viewed = new Set(
    items.flatMap(item => (item.view && item.page !== undefined ? [`${item.ms}\n${item.page}`] : [])),
  )
  const rank = (item: Item) => {
    if (item.view) return 1
    return item.page !== undefined && viewed.has(`${item.ms}\n${item.page}`) ? 2 : 0
  }
  return items.sort((a, b) => a.ms - b.ms || rank(a) - rank(b))
}

// For each item, the next one that names a page.
const nextNamed = (items: Item[]) => {
  const next: (Item | undefined)[] = []
  let ahead: Item | undefined
  for (let i = items.length - 1; i >= 0; i--) {
    next[i] = ahead
    if (items[i].page !== undefined) ahead = items[i]
  }
  return next
}

// How the visit arrived, as the backend attributes every event (`internal/attribution`) and the Overview's Referrers
// and Channels count it: the channel, with the referrer's domain or, for a tagged link without one, the campaign's
// source and name.
const wayInOf = (event: ActivityEvent) => {
  const channel = textOf(event, '$channel')
  const domain = textOf(event, '$referrerDomain')
  const source = textOf(event, '$utmSource')
  const campaign = textOf(event, '$utmCampaign')
  if (!channel && !domain && !source && !campaign) return undefined
  return { channel, source: domain ?? source, campaign: domain ? undefined : campaign }
}

type Head = Pick<Chapter, 'kind' | 'hero' | 'views'> & Partial<Pick<Chapter, 'back' | 'openedAt' | 'view'>>

type Draft = {
  id: string
  page?: string
  site?: string
  byView: boolean
  referrer?: string // the `$referrer` of the event that opened it
  events: ActivityEvent[]
  chapter: Omit<Chapter, 'steps' | 'firstStep'>
}

type Marker = Extract<Row, { type: 'marker' }>

// A trip out of the app, holding what arrived while it was away.
type Break = Omit<Extract<Row, { type: 'away' }>, 'steps' | 'firstStep'> & { events: ActivityEvent[] }

// The story in reading order, before its steps are folded and numbered.
type Entry = { type: 'chapter'; draft: Draft } | Marker | Break

const cardHero = (event: ActivityEvent) => propertiesCard(event.kind, event.customProperties, event.autoProperties).hero

// Reads a session, as the feed serves it (newest first), into the rows the Journey view draws: a chapter for each page or
// screen in the order they were seen, holding what happened there as steps.
export const storyOf = (events: ActivityEvent[]) => {
  const items = orderOf(events)
  if (items.length === 0) return []
  const first = items.find(({ event }) => !event.passive) ?? items[0]
  const start = first.ms
  const ahead = nextNamed(items)

  const entries: Entry[] = []
  const drafts: Draft[] = []
  let open: Draft | undefined
  let away: Break | undefined
  let openMarked = false
  // The chapter whose header a return to a page takes: the page's first, or the first one a view of it headed.
  const seen = new Map<string, Draft>()
  // Views of pages opened in a background tab, waiting for something to happen there.
  const waiting = new Map<string, Item>()
  const newTabs = new Set<string>()

  // Ends the open chapter, as the app leaving or a marker does.
  const end = (at: number) => {
    if (open) open.chapter.duration = at - open.chapter.start
    open = undefined
  }

  // Ends a trip out of the app.
  const endBreak = (at: number) => {
    if (away) away.duration = at - away.at
    away = undefined
  }

  const mark = (item: Item) => {
    const { event } = item
    entries.push({
      type: 'marker',
      key: event.eventId,
      // A passive event can come before the first thing they did.
      at: Math.max(0, item.ms - start),
      kind: event.kind,
      hero: cardHero(event),
      event,
    })
  }

  const begin = (item: Item, head: Head) => {
    const at = item.ms - start
    if (open) open.chapter.duration = at - open.chapter.start
    const draft = {
      id: item.event.eventId,
      page: item.page,
      site: item.site,
      byView: item.view,
      referrer: textOf(item.event, '$referrer'),
      events: [],
      chapter: { back: false, ...head, start: at },
    }
    drafts.push(draft)
    entries.push({ type: 'chapter', draft })
    if (item.page !== undefined && !seen.has(item.page)) seen.set(item.page, draft)
    return draft
  }

  for (const [i, item] of items.entries()) {
    const { event, url, page } = item
    const next = ahead[i]
    const at = item.ms - start
    const state = appStateOf(item.kind)

    // A passive event moves nothing: it joins what was open when it came in, and stands on its own where nothing was.
    if (event.passive) {
      const holder = away ?? open
      if (holder) holder.events.push(event)
      else mark(item)
      continue
    }
    // The app SDKs send an open each time the app comes to the foreground and a close each time it leaves (the
    // background pair only when an app calls them), so the lifecycle frames the chapters rather than joining them.
    // Leaving ends the open chapter and starts a break; one trip can send both a close and a background.
    if (state === 'close' || state === 'background') {
      if (!away) {
        end(at)
        away = { type: 'away', key: event.eventId, at, kind: event.kind, hero: cardHero(event), events: [] }
        entries.push(away)
      }
      continue
    }
    // Coming back ends the break. The session's first open, before any chapter, is marked, a tapped notification's
    // included; any other says nothing new: the second of a pair sent for one return, or the open after a notification
    // tapped to come back.
    if (state === 'open' || state === 'foreground') {
      if (away) {
        endBreak(at)
      } else if (item.kind === 'app_open' && !openMarked && drafts.length === 0) {
        openMarked = true
        mark(item)
      }
      continue
    }
    // A notification tapped while away ends the break there, and is the way back in.
    if (item.kind === 'notification_clicked' && away) {
      endBreak(at)
      mark(item)
      continue
    }
    if (away) {
      // Anything else that arrives while away is listed in the break: a notification received, an event a server sent.
      if (!item.view) {
        away.events.push(event)
        continue
      }
      // A screen is tracked only while it shows, so a view ends a break whose return was never sent: an app that sends
      // the background pair itself may send one half.
      endBreak(at)
    }
    // An install or an update sits between chapters, and so does a notification tapped with no chapter open: the way in.
    if (item.kind === 'app_install' || item.kind === 'app_update' || (item.kind === 'notification_clicked' && !open)) {
      end(at)
      mark(item)
      continue
    }

    // Another view of the page already open. A chapter that something on the page opened before its view (sent as the
    // page loaded: an app's screen runs its own code before the SDK sees it showing) takes the view's header, as if the
    // view had opened it.
    if (item.view && page !== undefined && page === open?.page) {
      open.chapter.views += 1
      if (!open.byView) {
        open.byView = true
        open.referrer = textOf(event, '$referrer')
        open.chapter.kind = event.kind
        open.chapter.hero = cardHero(event)
        open.chapter.view = event
        if (!seen.get(page)?.byView) seen.set(page, open)
      }
      continue
    }
    // A page view, then something on another page before any view: the browser SDK reads `$url` from the address bar
    // of the tab that sends, and sends a view on every load and history change, so the view was a tab opened in the
    // background. It is a step where it was opened, and its page waits for something to happen on it.
    const background = next !== undefined && !next.view && next.page !== page
    if (item.kind === 'page_view' && open && url && isAddress(url) && page !== undefined && background) {
      waiting.set(page, item)
      newTabs.add(event.eventId)
      open.events.push(event)
      continue
    }
    // Any other view opens a chapter, headed by its own card's drawing.
    if (item.view) {
      if (page !== undefined) waiting.delete(page)
      open = begin(item, { kind: event.kind, hero: cardHero(event), views: 1, view: event })
      continue
    }
    // Something on another page: another tab, or a screen with no screen view.
    if (url !== undefined && page !== undefined && page !== open?.page) {
      const tab = waiting.get(page)
      const before = seen.get(page)
      if (tab) {
        waiting.delete(page)
        open = begin(item, { kind: tab.event.kind, hero: cardHero(tab.event), views: 1, openedAt: tab.ms - start })
      } else if (before) {
        const { kind, hero } = before.chapter
        open = begin(item, { kind, hero, views: 0, back: true })
      } else if (!isAddress(url)) {
        const hero = { type: 'screen' as const, name: url, device: deviceKindOf(event.autoProperties) }
        open = begin(item, { kind: event.kind, hero, views: 0 })
      } else {
        open = begin(item, { kind: event.kind, hero: originCard(event.kind, event.autoProperties).hero, views: 0 })
      }
      open.events.push(event)
      continue
    }
    // Anything else happened where the open chapter is. With none open nothing names a page, and the app heads it.
    open ??= begin(item, { kind: event.kind, hero: appHero(event.autoProperties)?.hero, views: 0 })
    open.events.push(event)
  }

  // A foreground event may be the only record of a visit.
  if (entries.length === 0) mark(items[0])

  // ── Sites and sources ──

  // The session's own sites: cross-subdomain tracking keeps one session across the hosts of a domain.
  const sites = new Set(items.flatMap(item => (item.site ? [item.site] : [])))
  const divided = sites.size > 1

  if (drafts.length > 0) drafts[0].chapter.wayIn = wayInOf(first.event)

  // A new page load from outside the session's sites says where it came from, once for each site and referrer: the
  // browser sends a load's referrer on every event after it, single-page navigations included, and the first chapter's
  // is told by the way in. A chapter opened without a view carries its tab's old referrer, so it says nothing.
  const told = new Set<string>()
  for (const [i, draft] of drafts.entries()) {
    if (!draft.referrer || !draft.site || (i > 0 && !draft.byView)) continue
    const key = `${draft.site}\n${draft.referrer}`
    const from = placeOf(draft.referrer).site
    if (i > 0 && !told.has(key) && from && !sites.has(from)) draft.chapter.from = from
    told.add(key)
  }

  // A title that covers two or more pages of a site names the site, not the page (every page of Pug's own dashboard is
  // titled "Pug"), so those chapters lead with their address.
  const pagesByTitle = new Map<string, Set<string>>()
  for (const { chapter, site, page } of drafts) {
    if (chapter.hero?.type !== 'page' || !chapter.hero.title || !site || page === undefined) continue
    const key = `${site}\n${chapter.hero.title}`
    pagesByTitle.set(key, (pagesByTitle.get(key) ?? new Set<string>()).add(page))
  }

  const heroOf = ({ chapter: { hero }, site }: Draft) => {
    if (hero?.type !== 'page' || !site) return hero
    const naming = (pagesByTitle.get(`${site}\n${hero.title}`)?.size ?? 0) > 1
    const title = naming ? undefined : hero.title
    // Under its site's divider, an address shows its path alone.
    if (!divided) return { ...hero, title }
    return { ...hero, title, scheme: undefined, host: undefined, path: hero.path ?? '/' }
  }

  // ── Rows ──

  // Steps are numbered through the whole session in reading order, a break's included; chapters on their own.
  let firstStep = 1
  const stepsOf = (events: ActivityEvent[]) => {
    const ownStep = (event: ActivityEvent, last: Step) => event.passive !== last.event.passive
    const steps = foldSteps(events, start, ownStep).map(step =>
      newTabs.has(step.key) ? { ...step, newTab: true } : step,
    )
    const first = firstStep
    firstStep += steps.length
    return { steps, firstStep: first }
  }

  const rows: Row[] = []
  let number = 0
  let site: string | undefined
  for (const entry of entries) {
    if (entry.type === 'marker') {
      rows.push(entry)
    } else if (entry.type === 'away') {
      const { key, at, kind, duration, hero, events } = entry
      rows.push({ type: 'away', key, at, kind, duration, hero, ...stepsOf(events) })
    } else {
      const { draft } = entry
      if (divided && draft.site && draft.site !== site)
        rows.push({ type: 'site', key: `site-${draft.id}`, host: draft.site })
      site = draft.site ?? site
      number += 1
      const chapter = { ...draft.chapter, hero: heroOf(draft), ...stepsOf(draft.events) }
      rows.push({ type: 'chapter', key: draft.id, number, chapter })
    }
  }
  return rows
}
