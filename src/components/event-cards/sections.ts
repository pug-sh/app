import type { JsonObject } from '@bufbuild/protobuf'
import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { botOf } from '@/lib/auto-properties'
import {
  CRAWLER_CATEGORY_PROPERTY,
  CRAWLER_COMPANY_PROPERTY,
  CRAWLER_NAME_PROPERTY,
  CRAWLER_REQUEST_EVENT,
  CRAWLER_VERIFIED_PROPERTY,
} from '@/lib/crawlers'
import { resolveKind } from '@/lib/event-aliases'
import { i18n } from '@/lib/language'
import { propertyValueLabel } from '@/lib/property-values'
import { structToEntries } from '@/lib/struct'
import { hasEventSchema, partitionEventProps, resolveInlineProps } from '@/lib/well-known-events'
import {
  appHero,
  appStateHero,
  appStateOf,
  type CardHero,
  cardUrl,
  familyHero,
  isAddress,
  pageHero,
  propertyHero,
} from './heroes'

// What an event row's two hover cards list: the Properties card (an event's own properties) and the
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
  URL_PROPERTIES.has(key) ? cardUrl(value) : propertyValueLabel(key, value)

// ── Properties card ─────────────────────────────────────────────────────────

// Laid out by the event's well-known schema: its hero when the kind earns one, else its family's icon and the cell's
// headline first; then the schema's other fields in its order, then what the customer added (Custom), as the opened
// row splits them. A kind with no schema is one list.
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
    ? [{ rows: fields }, { title: t`Custom`, rows: extras }]
    : [{ rows: [...fields, ...extras] }]
  return { hero: fit?.hero ?? familyHero(kind), ...fitToLimit(sections) }
}

// ── Event card ──────────────────────────────────────────────────────────────

const SOURCE = ['$referrer', '$channel', '$utmSource', '$utmMedium', '$utmCampaign', '$utmTerm', '$utmContent']
// Context Pug knows leads the second group; any other System property follows, alphabetically. The app version
// arrives under either spelling (`$app_version` from the seed's mobile sessions).
const CONTEXT_FIRST = ['$locale', '$timezone', '$screenSize', '$appVersion', '$app_version', '$sdkVersion']
// `$pageTitle` isn't one: the page that leads the card shows it, and where no page leads, it stays a row.
const PLACED = new Set(['$url', ...SOURCE, ...CONTEXT_FIRST])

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

// What Pug calls the System properties its SDKs and ingest send. Add a new one here, since lint can't tell that a label
// built from its key is unmarked. A `$url` is a row only when it is an app's screen; a web one leads the card.
const SYSTEM_LABELS: Record<string, MessageDescriptor> = {
  $appBuild: msg`App build`,
  $appName: msg`App name`,
  $appPackage: msg`App package`,
  $appVersion: msg`App version`,
  $app_version: msg`App version`,
  $bot_reason: msg`Bot reason`,
  $bot_score: msg`Bot score`,
  $channel: msg`Channel`,
  $deviceManufacturer: msg`Device manufacturer`,
  $deviceType: msg`Device type`,
  $hostname: msg`Hostname`,
  $lib: msg`Lib`,
  $locale: msg`Language`,
  $networkType: msg`Network type`,
  $pageTitle: msg`Page title`,
  $passive: msg({ message: 'Passive', context: "an event that came in while the person wasn't there" }),
  $pathname: msg`Pathname`,
  $referrer: msg`Referrer`,
  $referrerDomain: msg`Referrer domain`,
  $screenHeight: msg`Screen height`,
  $screenScale: msg`Screen scale`,
  $screenSize: msg`Screen`,
  $screenWidth: msg`Screen width`,
  $sdkVersion: msg`SDK version`,
  $status_code: msg`Status code`,
  $timezone: msg`Time zone`,
  $url: msg`Current screen`,
  $utmCampaign: msg`UTM campaign`,
  $utmContent: msg`UTM content`,
  $utmMedium: msg`UTM medium`,
  $utmSource: msg`UTM source`,
  $utmTerm: msg`UTM term`,
  $verified_bot: msg`Verified bot`,
}
const ACRONYMS = new Set(['id', 'ip', 'os', 'sdk', 'url', 'utm'])

// Any other key reads as plain words once split: `$planTier` as Plan tier.
const systemLabel = (key: string) => {
  const label = Object.hasOwn(SYSTEM_LABELS, key) ? SYSTEM_LABELS[key] : undefined
  if (label) return i18n._(label)
  const words = key
    .replace(/^\$/, '')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s_]+/)
    .filter(Boolean)
    .map(word => (ACRONYMS.has(word) ? word.toUpperCase() : word))
  const text = words.join(' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const originRow = (key: string, value: string): Row => [systemLabel(key), systemValue(key, value)]

// A System key's camelCase spelling: `$app_version` reads `$appVersion`.
const camelCaseOf = (key: string) => key.replace(/_([a-z\d])/g, (_, c: string) => c.toUpperCase())

// Where the event came from: the page it happened on, or the app it came from, then how the visitor got there and
// the rest of the System properties the row doesn't already show.
export const originCard = (kind: string, autoProperties: JsonObject | undefined) => {
  const sent = structToEntries(autoProperties)
  const sentKeys = new Set(sent.map(([key]) => key))
  // Where a System property arrives under both spellings (the seed's mobile sessions spell the app version the old
  // way), the camelCase one is it, as for an event's own fields, and the other stays off the card.
  const entries = sent.filter(([key]) => camelCaseOf(key) === key || !sentKeys.has(camelCaseOf(key)))
  const values = new Map(entries)
  const canonical = resolveKind(kind)

  // A page view's own card leads with its page whatever the address, so this one keeps it too.
  const url = values.get('$url')
  const aboutAPage = canonical === 'page_view' || canonical === CRAWLER_REQUEST_EVENT
  const onAScreen = url !== undefined && !aboutAPage && !isAddress(url)
  const page = onAScreen ? undefined : pageHero(autoProperties)
  // A lifecycle event's own card draws its app, so this one has no lead; any other app event leads with its app.
  const state = appStateOf(canonical)
  const lead = page || state ? undefined : appHero(autoProperties)

  // What the lead or either card's drawing shows stays out of the rows.
  const drawn = new Set(lead?.keys ?? (state ? appStateHero(state, autoProperties).keys : []))
  if (page) {
    drawn.add('$url')
    drawn.add('$pageTitle')
  }
  // A screen view's own card names its screen.
  if (canonical === 'screen_view') drawn.add('$url')

  const pick = (keys: string[]) =>
    keys.flatMap(key => {
      const value = values.get(key)
      return value === undefined || drawn.has(key) ? [] : [originRow(key, value)]
    })

  const crawler = kind === CRAWLER_REQUEST_EVENT
  const bot = botOf(autoProperties)
  const rest = entries
    .filter(([key]) => {
      if (PLACED.has(key) || ON_THE_ROW.has(key) || drawn.has(key) || key === '$projectId') return false
      if (crawler && ON_THE_CRAWLER_LABEL.has(key)) return false
      if (key === BOT_SCORE && !bot) return false
      const source = DERIVED_FROM[key]
      return source === undefined || !values.has(source)
    })
    .map(([key, value]) => originRow(key, value))
    .sort(byKey)

  return {
    hero: page ?? lead?.hero,
    ...fitToLimit([{ rows: pick(['$url', ...SOURCE]) }, { rows: [...pick(CONTEXT_FIRST), ...rest] }]),
  }
}
