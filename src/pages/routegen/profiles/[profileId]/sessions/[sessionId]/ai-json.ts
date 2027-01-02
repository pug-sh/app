/* oxlint-disable lingui/no-unlocalized-strings, pug/format-in-one-place -- an AI chat reads it, in English */
import type { JsonObject, JsonValue } from '@bufbuild/protobuf'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { type CardHero, isAddress } from '@/components/event-cards/heroes'
import { replayClock } from '@/lib/duration'
import { activeOf, datedOf, withoutPassiveMark } from '@/lib/passive-events'
import type { Step } from './fold'
import { SESSION_EVENT_CAP } from './load'
import type { Chapter, Row, WayIn } from './story'
import { msOf } from './time'

// What the AI reads first: what the document is, and how to read it.
const ABOUT = [
  "One visitor's session in Pug, a product analytics tool, oldest first: the pages or screens they were on, and what they did on each.",
  '"at" is the time since the session\'s first event (m:ss, or h:mm:ss past an hour).',
  'A step with a count stands for that many repeats (scrolls, or clicks on one spot) and shows one of them.',
  'A chapter marked back is a page they returned to without loading it again; an away entry is a stretch with the app in the background, holding what arrived meanwhile.',
  'Properties are listed once, at the widest level where they hold: session.context for those the same on every event in the session, and the context of a chapter or an away entry for those the same on every event it lists.',
].join(' ')

// formatDuration follows the app's language.
const englishDuration = (ms: number) => {
  if (ms < 1000) return '< 1s'
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

const PASSIVE = [
  'An event marked passive came in without the visitor, such as a push notification or a renewed subscription.',
  'A minus in its "at" says that it came before the visitor did anything.',
  "The session's times, duration and number of events leave it out, and so does every context: it lists all of its own properties.",
].join(' ')

const TRUNCATED = `Only its last ${SESSION_EVENT_CAP.toLocaleString('en-US')} events are included; its start is missing.`

const LEFT_OUT =
  'Details that could identify the visitor were left out on purpose: the profile id, IP address, location finer than the city, ad-click ids and URL query strings.'

// Where the visitor is, finer than the city, and the ids an ad click carries. The backend strips `$ip` at ingest, but
// older events still hold it.
const IDENTIFYING = new Set([
  '$ip',
  '$latitude',
  '$longitude',
  '$postalCode',
  '$metroCode',
  '$gclid',
  '$fbclid',
  '$msclkid',
  '$ttclid',
])

// An address without its query, where a reset link keeps its token and a sign-up link an email. A fragment stays only
// when it is a route (`#/`, `#!/`), which names the page as story.ts reads it, and loses the route's own query; any
// other can carry a token (`#access_token=`).
const withoutQuery = (url: string) => {
  const at = url.indexOf('#')
  const fragment = at === -1 ? '' : url.slice(at)
  const route = /^#!?\//.test(fragment) ? fragment.split('?')[0] : ''
  return (at === -1 ? url : url.slice(0, at)).split('?')[0] + route
}

// The query cut from an address, or from a path: the route an app's SDK sends where a browser sends an address (the
// Flutter SDK's `/reset?token=abc`, in `$url`, `$referrer` and a screen view's `screenName`). Other text is a name, an
// app's screen name `Search?q` for one, and is left alone.
const cutQuery = (text: string) => (isAddress(text) || text.startsWith('/') ? withoutQuery(text) : text)

// The same for every string in a value, however deep: an app's own properties can hold addresses in lists and objects.
const cutQueries = (value: JsonValue): JsonValue => {
  if (typeof value === 'string') return cutQuery(value)
  if (Array.isArray(value)) return value.map(cutQueries)
  if (value !== null && typeof value === 'object') return cutQueriesOf(value)
  return value
}
const cutQueriesOf = (object: JsonObject) =>
  Object.fromEntries(Object.entries(object).map(([key, value]) => [key, cutQueries(value)]))

// Auto properties without what could identify the visitor.
const leaveOut = (auto: JsonObject) =>
  cutQueriesOf(Object.fromEntries(Object.entries(auto).filter(([key]) => !IDENTIFYING.has(key))))

// Where a chapter is, from its header. In a session across sites a page's header holds its path alone, under the
// site's entry, so its address is cut with no scheme to go by.
const placeOf = (hero: CardHero | undefined, identifying: boolean) => {
  switch (hero?.type) {
    case 'page': {
      const url = [hero.scheme, hero.host, hero.path].join('')
      return { type: 'page' as const, title: hero.title, url: (identifying ? url : withoutQuery(url)) || undefined }
    }
    case 'screen':
      return { type: 'screen' as const, name: identifying ? hero.name : cutQuery(hero.name) }
    case 'app':
    case 'app-state':
      return { type: 'app' as const, name: hero.name, version: hero.version }
  }
}

type StepEntry = {
  step: number
  at: string
  event: string
  count?: number
  new_tab?: true
  passive?: true
  properties: JsonObject
}

// One entry per Journey row. A key left undefined is left out of the copy, as JSON.stringify leaves it out.
type StoryEntry =
  | {
      type: 'chapter'
      number: number
      at: string
      time_here?: string
      place?: ReturnType<typeof placeOf>
      views?: number
      back?: true
      opened_in_new_tab_at?: string
      way_in?: WayIn
      from?: string
      properties?: JsonObject
      context: JsonObject
      steps: StepEntry[]
    }
  | { type: 'away'; at: string; duration?: string; context: JsonObject; steps: StepEntry[] }
  | { type: 'event'; at: string; event: string; passive?: true; properties: JsonObject }
  | { type: 'site'; host: string }

// The auto properties every event of a group holds with the same value. They are compared as JSON text, so `0`,
// `false` and `''` count like any value, and a key one event lacks stays on the events that have it.
const sharedOf = (autos: JsonObject[]) => {
  const [first, ...rest] = autos
  if (first === undefined) return {}
  return Object.fromEntries(
    Object.entries(first).filter(([key, value]) => {
      const text = JSON.stringify(value)
      return rest.every(auto => Object.hasOwn(auto, key) && JSON.stringify(auto[key]) === text)
    }),
  )
}

type Session = {
  sessionId: string
  profileId: string
  events: ActivityEvent[] // as the feed serves them, newest first, and never none
  rows: Row[] // storyOf(events)
  truncated: boolean
  identifying: boolean // keep what could identify the visitor
}

// A session as JSON for an AI chat: the session, then its story as the Journey view tells it, each property said once,
// at the widest level where it holds.
export const sessionForAI = ({ sessionId, profileId, events, rows, truncated, identifying }: Session) => {
  // Each event's auto properties, read once and prepared before anything is shared, so two addresses that differ only
  // in a query left out are one.
  const prepare = identifying ? (auto: JsonObject) => auto : leaveOut
  const autos = new Map<ActivityEvent, JsonObject>()
  const autoOf = (event: ActivityEvent) => {
    const read = autos.get(event) ?? prepare(withoutPassiveMark(event).autoProperties ?? {})
    autos.set(event, read)
    return read
  }

  // A passive event comes from somewhere else, often a server that knows no browser and no address. So it lists its own
  // in full, or the others would each have to.
  const active = activeOf(events)
  const context = sharedOf(active.map(autoOf))

  // A chapter's or an away entry's: what the events it lists share beyond the session's. One event shares nothing.
  const contextOf = (listed: ActivityEvent[]) => {
    const sharing = activeOf(listed)
    if (sharing.length < 2) return {}
    const shared = Object.entries(sharedOf(sharing.map(autoOf)))
    return Object.fromEntries(shared.filter(([key]) => !Object.hasOwn(context, key)))
  }

  // An event's own: its custom properties, then the auto ones neither context holds. A custom key keeps its value.
  // With the details left out, the custom ones lose their queries too: an SDK fills some of them with an address.
  const propertiesOf = (event: ActivityEvent, group: JsonObject) => {
    const sent = event.customProperties ?? {}
    const custom = identifying ? sent : cutQueriesOf(sent)
    const said = event.passive ? {} : { ...context, ...group }
    const left = Object.entries(autoOf(event)).filter(
      ([key]) => !Object.hasOwn(custom, key) && !Object.hasOwn(said, key),
    )
    return Object.fromEntries([...Object.entries(custom), ...left])
  }

  const stepsOf = (steps: Step[], firstStep: number, group: JsonObject) =>
    steps.map(
      (step, i): StepEntry => ({
        step: firstStep + i,
        at: replayClock(step.at),
        event: step.event.kind,
        count: step.count > 1 ? step.count : undefined,
        new_tab: step.newTab || undefined,
        passive: step.event.passive || undefined,
        properties: propertiesOf(step.event, group),
      }),
    )

  const chapterOf = (number: number, chapter: Chapter): StoryEntry => {
    const group = contextOf([...(chapter.view ? [chapter.view] : []), ...chapter.steps.map(step => step.event)])
    return {
      type: 'chapter',
      number,
      at: replayClock(chapter.start),
      time_here: chapter.duration === undefined ? undefined : englishDuration(chapter.duration),
      place: placeOf(chapter.hero, identifying),
      views: chapter.views > 1 ? chapter.views : undefined,
      back: chapter.back || undefined,
      opened_in_new_tab_at: chapter.openedAt === undefined ? undefined : replayClock(chapter.openedAt),
      way_in: chapter.wayIn,
      from: chapter.from,
      properties: chapter.view && propertiesOf(chapter.view, group),
      context: group,
      steps: stepsOf(chapter.steps, chapter.firstStep, group),
    }
  }

  const story = rows.map((row): StoryEntry => {
    switch (row.type) {
      case 'chapter':
        return chapterOf(row.number, row.chapter)
      case 'away': {
        const group = contextOf(row.steps.map(step => step.event))
        return {
          type: 'away',
          at: replayClock(row.at),
          duration: row.duration === undefined ? undefined : englishDuration(row.duration),
          context: group,
          steps: stepsOf(row.steps, row.firstStep, group),
        }
      }
      case 'marker':
        return {
          type: 'event',
          at: replayClock(row.at),
          event: row.kind,
          passive: row.event.passive || undefined,
          properties: propertiesOf(row.event, {}),
        }
      case 'site':
        return { type: 'site', host: row.host }
    }
  })

  const dated = datedOf(events)
  const start = msOf(dated[dated.length - 1])
  const end = msOf(dated[0])
  const hasPassive = active.length < events.length
  return {
    about: [ABOUT, hasPassive && PASSIVE, truncated && TRUNCATED, !identifying && LEFT_OUT].filter(Boolean).join(' '),
    session: {
      id: sessionId,
      profile: identifying ? profileId : undefined,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      duration: active.length > 0 ? englishDuration(end - start) : undefined,
      events: active.length,
      first_event: active.at(-1)?.kind,
      last_event: active.at(0)?.kind,
      truncated,
      context,
    },
    story,
  }
}
