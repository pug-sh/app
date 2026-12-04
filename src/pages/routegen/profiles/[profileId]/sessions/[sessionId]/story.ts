import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { appHero, type CardHero, deviceKindOf, isAddress } from '@/components/event-cards/heroes'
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
  steps: Step[]
  firstStep: number // the number of its first step
}

export type Row =
  | { type: 'chapter'; key: string; number: number; chapter: Chapter }
  | { type: 'site'; key: string; host: string }
  | { type: 'marker'; key: string; at: number; kind: string; hero?: CardHero }
  | { type: 'away'; key: string; at: number; duration?: number; hero?: CardHero; steps: Step[]; firstStep: number }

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
  const url = textOf(event, '$url')
  const place = url === undefined ? undefined : placeOf(url)
  return { event, kind, ms: msOf(event), url, page: place?.page, site: place?.site, view: VIEWS.has(kind) }
}

type Item = ReturnType<typeof itemOf>

// Oldest first. Within one millisecond a view goes last: a single-page app that changes route in a click handler sends
// the click and the view together, and the click belongs to the page it was clicked on.
const orderOf = (events: ActivityEvent[]) =>
  events
    .toReversed()
    .map(itemOf)
    .sort((a, b) => a.ms - b.ms || Number(a.view) - Number(b.view))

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

type Head = Pick<Chapter, 'kind' | 'hero' | 'views'> & Partial<Pick<Chapter, 'back' | 'openedAt'>>

type Draft = {
  id: string
  page?: string
  site?: string
  byView: boolean
  referrer?: string // the `$referrer` of the event that opened it
  events: ActivityEvent[]
  chapter: Omit<Chapter, 'steps' | 'firstStep'>
}

const cardHero = (event: ActivityEvent) => propertiesCard(event.kind, event.customProperties, event.autoProperties).hero

// Reads a session, as the feed serves it (newest first), into the rows the Steps view draws: a chapter for each page or
// screen in the order they were seen, holding what happened there as steps.
export const storyOf = (events: ActivityEvent[]) => {
  const items = orderOf(events)
  if (items.length === 0) return []
  const start = items[0].ms
  const ahead = nextNamed(items)

  const drafts: Draft[] = []
  let open: Draft | undefined
  // A page's first header, for a return to it.
  const seen = new Map<string, Head>()
  // Views of pages opened in a background tab, waiting for something to happen there.
  const waiting = new Map<string, Item>()
  const newTabs = new Set<string>()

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
    if (item.page !== undefined && !seen.has(item.page))
      seen.set(item.page, { kind: head.kind, hero: head.hero, views: 0 })
    return draft
  }

  for (const [i, item] of items.entries()) {
    const { event, url, page } = item
    const next = ahead[i]

    // Another view of the page already open.
    if (item.view && page !== undefined && page === open?.page) {
      open.chapter.views += 1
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
      open = begin(item, { kind: event.kind, hero: cardHero(event), views: 1 })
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
        open = begin(item, { ...before, back: true })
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

  // ── Sites and sources ──

  // The session's own sites: cross-subdomain tracking keeps one session across the hosts of a domain.
  const sites = new Set(items.flatMap(item => (item.site ? [item.site] : [])))
  const divided = sites.size > 1

  if (drafts.length > 0) drafts[0].chapter.wayIn = wayInOf(items[0].event)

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

  const rows: Row[] = []
  let firstStep = 1
  let site: string | undefined
  for (const [i, draft] of drafts.entries()) {
    const steps = foldSteps(draft.events, start).map(step => (newTabs.has(step.key) ? { ...step, newTab: true } : step))
    if (divided && draft.site && draft.site !== site)
      rows.push({ type: 'site', key: `site-${draft.id}`, host: draft.site })
    site = draft.site ?? site
    const chapter = { ...draft.chapter, hero: heroOf(draft), steps, firstStep }
    rows.push({ type: 'chapter', key: draft.id, number: i + 1, chapter })
    firstStep += steps.length
  }
  return rows
}
