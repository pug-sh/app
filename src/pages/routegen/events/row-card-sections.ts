import type { JsonObject } from '@bufbuild/protobuf'
import { botOf } from '@/lib/auto-properties'
import {
  CRAWLER_CATEGORY_PROPERTY,
  CRAWLER_COMPANY_PROPERTY,
  CRAWLER_NAME_PROPERTY,
  CRAWLER_REQUEST_EVENT,
  CRAWLER_VERIFIED_PROPERTY,
} from '@/lib/crawlers'
import { propertyValueLabel } from '@/lib/property-values'
import { structToEntries } from '@/lib/struct'
import { hasEventSchema, partitionEventProps, resolveInlineProps } from '@/lib/well-known-events'
import { type CardHero, pageHero, propertyHero, shortUrl } from './row-card-heroes'

// What the Events page's two hover cards list: the Properties card (an event's own properties) and the
// event card (where it came from, from the System properties the row doesn't show).

type Row = [string, string]
// A section without a title follows the one before it after a gap. A title marks another kind of property.
type CardSection = { title?: string; rows: Row[] }
export type Card = { hero?: CardHero; sections: CardSection[]; hidden: number }

// A card is a quick look, and the opened row is where everything lives: past this, a card counts what it left.
const ROW_LIMIT = 10

const byKey = (a: Row, b: Row) => a[0].localeCompare(b[0], 'en')

// Fills the sections in order, so the first ones keep their rows, and drops any left empty.
const fitToLimit = (sections: CardSection[]) => {
  let room = ROW_LIMIT
  let hidden = 0
  const fitted: CardSection[] = []
  for (const section of sections) {
    const shown = section.rows.slice(0, room)
    room -= shown.length
    hidden += section.rows.length - shown.length
    if (shown.length > 0) fitted.push({ ...section, rows: shown })
  }
  return { sections: fitted, hidden }
}

const URL_PROPERTIES = new Set(['$url', '$referrer'])

// Coded values ($locale) read as names, as they do in filters.
const systemValue = (key: string, value: string) =>
  URL_PROPERTIES.has(key) ? shortUrl(value) : propertyValueLabel(key, value)

// ── Properties card ─────────────────────────────────────────────────────────

// Laid out by the event's well-known schema: its hero when the kind earns one, else the cell's headline first; then
// the schema's other fields in its order, then what the customer added (Custom), as the opened row splits them. A
// kind with no schema is one list.
export const propertiesCard = (
  kind: string,
  customProperties: JsonObject | undefined,
  autoProperties: JsonObject | undefined,
) => {
  const fit = propertyHero(kind, customProperties, autoProperties)
  // The headline is a well-known kind's lead fields, or the System property a page view is about ($url), whose
  // key loses its `$` beside the event's own. A hero already says what the headline would.
  const headlinePairs = fit ? [] : resolveInlineProps(kind, customProperties, autoProperties).headlinePairs
  const lead = headlinePairs.map(
    ([key, value]): Row => (key.startsWith('$') ? [key.slice(1), systemValue(key, value)] : [key, value]),
  )
  const shown = new Set(fit ? fit.keys : headlinePairs.map(([key]) => key))
  const { schemaProps, extraProps } = partitionEventProps(kind, customProperties)
  const fields = [...lead, ...schemaProps.filter(([key]) => !shown.has(key))]
  const extras = extraProps.filter(([key]) => !shown.has(key)).sort(byKey)

  const sections: CardSection[] = hasEventSchema(kind)
    ? [{ rows: fields }, { title: 'Custom', rows: extras }]
    : [{ rows: [...fields, ...extras] }]
  return { hero: fit?.hero, ...fitToLimit(sections) }
}

// ── Event card ──────────────────────────────────────────────────────────────

const SOURCE = ['$referrer', '$channel', '$utmSource', '$utmMedium', '$utmCampaign', '$utmTerm', '$utmContent']
// Context Pug knows leads the second group; any other System property follows, alphabetically. The app version
// arrives under either spelling (`$app_version` from the seed's mobile sessions).
const CONTEXT_FIRST = ['$locale', '$timezone', '$screenSize', '$appVersion', '$app_version', '$sdkVersion']
const PLACED = new Set(['$url', '$pageTitle', ...SOURCE, ...CONTEXT_FIRST])

// The Location and Platform cells have cards of their own, and these are what they stand for.
const ON_THE_ROW = new Set([
  '$country',
  '$region',
  '$city',
  '$continent',
  '$latitude',
  '$longitude',
  '$postalCode',
  '$metroCode',
  '$ip',
  '$browser',
  '$browserVersion',
  '$os',
  '$osVersion',
  '$device',
  '$deviceModel',
  '$platform',
  '$mobile',
  '$bot',
])

// A crawler request's Platform cell is its crawler label, which shows these.
const ON_THE_CRAWLER_LABEL = new Set([
  CRAWLER_NAME_PROPERTY,
  CRAWLER_COMPANY_PROPERTY,
  CRAWLER_CATEGORY_PROPERTY,
  CRAWLER_VERIFIED_PROPERTY,
])

// Ingest derives each of these from the property named, so the card skips it when that one is there.
const DERIVED_FROM: Record<string, string> = {
  $pathname: '$url',
  $hostname: '$url',
  $referrerDomain: '$referrer',
  $screenWidth: '$screenSize',
  $screenHeight: '$screenSize',
}

// Cloudflare's score, from 1 (automated) to 99 (human), on nearly every visit. It only explains a visit the row
// marks as automated, and on any other it raises a question the card can't answer.
const BOT_SCORE = '$bot_score'

// Most System keys read as plain words once split (`$utmSource` as UTM source, `$bot_reason` as Bot reason).
const RENAMED: Record<string, string> = { $locale: 'Language', $timezone: 'Time zone', $screenSize: 'Screen' }
const ACRONYMS = new Set(['id', 'ip', 'os', 'sdk', 'url', 'utm'])

const systemLabel = (key: string) => {
  const renamed = RENAMED[key]
  if (renamed) return renamed
  const words = key
    .replace(/^\$/, '')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s_]+/)
    .filter(Boolean)
    .map(word => (ACRONYMS.has(word) ? word.toUpperCase() : word))
  const label = words.join(' ')
  return label.charAt(0).toUpperCase() + label.slice(1)
}

const originRow = (key: string, value: string): Row => [systemLabel(key), systemValue(key, value)]

// Where the event came from: the page it happened on, then how the visitor got there and the rest of the
// System properties the row doesn't already show.
export const originCard = (kind: string, autoProperties: JsonObject | undefined) => {
  const entries = structToEntries(autoProperties)
  const values = new Map(entries)
  const pick = (keys: string[]) =>
    keys.flatMap(key => {
      const value = values.get(key)
      return value === undefined ? [] : [originRow(key, value)]
    })

  const crawler = kind === CRAWLER_REQUEST_EVENT
  const bot = botOf(autoProperties)
  const rest = entries
    .filter(([key]) => {
      if (PLACED.has(key) || ON_THE_ROW.has(key) || key === '$projectId') return false
      if (crawler && ON_THE_CRAWLER_LABEL.has(key)) return false
      if (key === BOT_SCORE && !bot) return false
      const source = DERIVED_FROM[key]
      return source === undefined || !values.has(source)
    })
    .map(([key, value]) => originRow(key, value))
    .sort(byKey)

  return {
    hero: pageHero(autoProperties),
    ...fitToLimit([{ rows: pick(SOURCE) }, { rows: [...pick(CONTEXT_FIRST), ...rest] }]),
  }
}
