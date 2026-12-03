import type { JsonObject } from '@bufbuild/protobuf'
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

// What the Events page's two hover cards list: the Properties card (an event's own properties) and the
// event card (where it came from, from the System properties the row doesn't show).

type Row = [string, string]
type CardSection = { title: string; rows: Row[] }

// A card is a quick look, and the opened row is where everything lives: past this, a card counts what it left.
const ROW_LIMIT = 10

const byKey = (a: Row, b: Row) => a[0].localeCompare(b[0], 'en')

// Fills the sections in order, so the first ones keep their rows, and drops any left empty.
const fitToLimit = (sections: CardSection[]) => {
  let room = ROW_LIMIT
  let hidden = 0
  const fitted: CardSection[] = []
  for (const { title, rows } of sections) {
    const shown = rows.slice(0, room)
    room -= shown.length
    hidden += rows.length - shown.length
    if (shown.length > 0) fitted.push({ title, rows: shown })
  }
  return { sections: fitted, hidden }
}

// A card this narrow has no room for the scheme, or for the slash after a bare host.
const shortUrl = (url: string) => url.replace(/^[a-z][a-z\d+.-]*:\/\//i, '').replace(/^([^/?#]*)\/$/, '$1')

const URL_PROPERTIES = new Set(['$url', '$referrer'])

// System keys lose their `$`; coded values ($locale) read as names, as they do in filters.
const systemRow = (key: string, value: string): Row => [
  key.replace(/^\$/, ''),
  URL_PROPERTIES.has(key) ? shortUrl(value) : propertyValueLabel(key, value),
]

// ── Properties card ─────────────────────────────────────────────────────────

// Laid out by the event's well-known schema: the cell's headline first, then the schema's other fields in its
// order, then what the customer added (Custom), as the opened row splits them. A kind with no schema is one list.
export const propertiesCard = (
  kind: string,
  customProperties: JsonObject | undefined,
  autoProperties: JsonObject | undefined,
) => {
  // The headline is a well-known kind's lead fields, or the System property a page view is about ($url).
  const { headlinePairs } = resolveInlineProps(kind, customProperties, autoProperties)
  const lead = headlinePairs.map(([key, value]): Row => (key.startsWith('$') ? systemRow(key, value) : [key, value]))
  const leadKeys = new Set(headlinePairs.map(([key]) => key))
  const { schemaProps, extraProps } = partitionEventProps(kind, customProperties)
  const fields = [...lead, ...schemaProps.filter(([key]) => !leadKeys.has(key))]
  const extras = extraProps.filter(([key]) => !leadKeys.has(key)).sort(byKey)

  if (!hasEventSchema(kind)) return fitToLimit([{ title: 'Properties', rows: [...fields, ...extras] }])
  return fitToLimit([
    { title: 'Properties', rows: fields },
    { title: 'Custom', rows: extras },
  ])
}

// ── Event card ──────────────────────────────────────────────────────────────

const PAGE = ['$url', '$pageTitle']
const SOURCE = ['$referrer', '$channel', '$utmSource', '$utmMedium', '$utmCampaign', '$utmTerm', '$utmContent']
// Context Pug knows leads Other; any other System property follows, alphabetically.
const OTHER_FIRST = ['$locale', '$timezone', '$screenSize', '$appVersion', '$sdkVersion']
const GROUPED = new Set([...PAGE, ...SOURCE, ...OTHER_FIRST])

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

// Where the event came from: the System properties the row doesn't already show, as Page, Source and Other.
export const originCard = (kind: string, autoProperties: JsonObject | undefined) => {
  const entries = structToEntries(autoProperties)
  const values = new Map(entries)
  const pick = (keys: string[]) =>
    keys.flatMap(key => {
      const value = values.get(key)
      return value === undefined ? [] : [systemRow(key, value)]
    })

  const crawler = kind === CRAWLER_REQUEST_EVENT
  const rest = entries
    .filter(([key]) => {
      if (GROUPED.has(key) || ON_THE_ROW.has(key) || key === '$projectId') return false
      if (crawler && ON_THE_CRAWLER_LABEL.has(key)) return false
      const source = DERIVED_FROM[key]
      return source === undefined || !values.has(source)
    })
    .sort(byKey)
    .map(([key, value]) => systemRow(key, value))

  return fitToLimit([
    { title: 'Page', rows: pick(PAGE) },
    { title: 'Source', rows: pick(SOURCE) },
    { title: 'Other', rows: [...pick(OTHER_FIRST), ...rest] },
  ])
}
