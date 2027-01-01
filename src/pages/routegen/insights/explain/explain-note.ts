import { t } from '@lingui/core/macro'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, type PropertyFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Finding } from '@/api/genproto/shared/findings/v1/findings_pb'
import type { EventQuery, InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { picksVisits } from '@/components/event-filters/visit-filters'
import { emptyNote, type NoteDraft } from '@/data/annotations.atoms'
import { chartFiltersLabel, filterLabel, subjectLabel } from '@/lib/chart-query-label'
import { resolveKind } from '@/lib/event-aliases'
import { takesEither } from '@/lib/insights-link'
import { formatCount } from '@/lib/intl'
import { onlyValue } from '@/lib/listed-event'
import { DAY_MS } from '../charts/note-ranges'
import { verbatim } from '../charts/note-text'
import { explainRows, isDimension, type PropertyRows } from './explain-rows'
import { comparison, countOf, formatAverage, inMinutes, spanOf, standingOf, unitOf, usualLine } from './explain-words'

// How many have to share a value before it is named: a page's address can be one person's, and no erasure reaches a
// note's words. That person can look at it often, so a count of views has to be higher.
const SHARED_BY = 15
const VIEWS_A_DAY = 100
const LONGEST_NAME = 40
// Of the 500 characters a note can have, so that some are left for the reason.
const LONGEST_TEXT = 430

const RISING = '\u{1f4c8}'
const FALLING = '\u{1f4c9}'

// The properties whose values say what they are: "macOS", but "Page /checkout" and "Language German".
const CLEAR = ['$country', '$region', '$city', '$os', '$browser', '$device', '$platform']

const isView = (kind: string) => ['page_view', 'screen_view'].includes(resolveKind(kind))

const shortName = (name: string) => {
  if (name.length <= LONGEST_NAME) return verbatim(name)
  // Half an emoji at the cut would reach the server as a broken character.
  return verbatim(`${name.slice(0, LONGEST_NAME - 1).replace(/[\ud800-\udbff]$/, '')}…`)
}

// What there was more or less of, each a message of its own: a language can put the noun anywhere.
const titleOf = (unit: ReturnType<typeof unitOf>, name: string, count: string, rose: boolean) => {
  switch (unit) {
    case 'visitors':
      return rose ? t`More visitors than usual: ${count}` : t`Fewer visitors than usual: ${count}`
    case 'pageviews':
      return rose ? t`More pageviews than usual: ${count}` : t`Fewer pageviews than usual: ${count}`
    case 'screenViews':
      return rose ? t`More screen views than usual: ${count}` : t`Fewer screen views than usual: ${count}`
    case 'users':
      if (name)
        return rose ? t`More users with ${name} than usual: ${count}` : t`Fewer users with ${name} than usual: ${count}`
      return rose ? t`More users than usual: ${count}` : t`Fewer users than usual: ${count}`
    case 'events':
      if (name) return rose ? t`More ${name} events than usual: ${count}` : t`Fewer ${name} events than usual: ${count}`
      return rose ? t`More events than usual: ${count}` : t`Fewer events than usual: ${count}`
  }
}

// What these say goes for everybody they let in.
const OF_ALL = [FilterOperator.CONTAINS, FilterOperator.IS_SET, FilterOperator.IS_NOT_SET]

// A filter as the one thing that everybody it lets in has, so that their count says how many share it. "Is not" lets in
// whoever hasn't it, and a list whoever has something else on it.
const whatAllHave = (filter: PropertyFilter) => {
  if (OF_ALL.includes(filter.operator)) return filter
  const value = onlyValue(filter)
  return value === undefined ? undefined : { ...filter, operator: FilterOperator.EQUALS, value, values: [] }
}

type Row = Pick<PropertyRows, 'property' | 'name'> & PropertyRows['values'][number]

const lineOf = ({ property, name, value, label, count, baseline = 0 }: Row) => {
  const now = formatCount(count)
  const before = formatAverage(baseline)
  // The empty value's name is ours.
  const what = value ? shortName(label) : label
  return !value || CLEAR.includes(property)
    ? t`${what}: ${now} instead of ${before}`
    : t`${name} ${what}: ${now} instead of ${before}`
}

// A note that keeps an answer: over the time it is about, with what moved most in its words. They begin with an empty
// line, for the reason.
export const explainNote = (
  finding: Finding,
  { spec, event, timeZone }: { spec: InsightQuerySpec; event: EventQuery; timeZone: string },
): NoteDraft => {
  const chartQuery = { ...spec, events: [event], formulas: [] }
  const kind = event.event?.kind ?? ''
  const { observed } = finding
  const whole = observed ? countOf(observed) : 0
  const usual = observed?.baseline ?? 0
  const rose = standingOf(finding) !== 'fewer'
  const unit = unitOf(finding)
  const { from, end } = inMinutes(spanOf(finding))

  const isOfPeople = unit === 'visitors' || unit === 'users'
  const manyViews = VIEWS_A_DAY * Math.max(1, (end.getTime() - from.getTime()) / DAY_MS)
  const isShared = (property: string, count: number, baseline: number) =>
    Math.max(count, baseline) >= (property === '$pathname' && !isOfPeople ? manyViews : SHARED_BY)
  // Where either of two filters is enough, nobody has to have what this one asks for.
  const either = takesEither(spec)
  // A filter's value can be one person's too, such as an email.
  const say = (filter: PropertyFilter) => {
    const isOurs = [PropertySource.UNSPECIFIED, PropertySource.AUTO].includes(filter.source) || picksVisits(filter)
    const named = isOurs && isDimension(filter.property) && !either ? whatAllHave(filter) : undefined
    if (named && isShared(filter.property, whole, usual)) return filterLabel(named)
    const property = subjectLabel(filter)
    return t`filtered by ${property}`
  }
  const title = titleOf(unit, isView(kind) ? '' : shortName(kind), formatCount(whole), rose)
  const filters = shortName(chartFiltersLabel(chartQuery, say))

  const { groups, same } = explainRows(finding)
  const named = groups.map(({ rows: { property, name, values } }): Row[] =>
    values
      .filter(({ value }) => value || property === '$referrerDomain')
      .filter(({ count, baseline = 0 }) => isShared(property, count, baseline))
      .map(each => ({ property, name, ...each })),
  )
  // How much further than all of it a value went, the same way.
  const beyond = ({ count, baseline = 0 }: Row) =>
    usual === 0 ? count : (count - (baseline * whole) / usual) * (rose ? 1 : -1)
  const [first] = named.flat().toSorted((a, b) => beyond(b) - beyond(a))
  // What moved most for each of the other questions.
  const others = named.flatMap(rows => rows.slice(0, 1)).filter(({ property }) => property !== first.property)
  const rows = first ? [first, ...others] : []

  const compared = [usualLine(finding), comparison(finding, timeZone)].filter(line => line !== undefined)
  const lines = ['', filters ? t`${title} (${filters})` : title, ...compared]
  const details = same
    ? [t`About the same everywhere: no source, page or group of people stands out.`]
    : rows.map(row => `- ${lineOf(row)}`)
  while (details.length > 0 && [...lines, ...details].join('\n').length > LONGEST_TEXT) details.pop()

  return {
    ...emptyNote(from),
    end,
    text: [...lines, ...details].join('\n'),
    emoji: rose ? RISING : FALLING,
    category: isView(kind) ? Category.TRAFFIC : Category.UNSPECIFIED,
    chartQuery,
  }
}
