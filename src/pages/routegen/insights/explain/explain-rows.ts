import { msg, t } from '@lingui/core/macro'
import type { DimensionChange, Finding, Observed } from '@/api/genproto/shared/findings/v1/findings_pb'
import { i18n } from '@/lib/language'
import { propertyValueLabel } from '@/lib/property-values'
import { countOf, weeksThatCount } from './explain-words'

const NAMES = new Map([
  ['$referrerDomain', msg`Referrer`],
  ['$channel', msg`Channel`],
  ['$utmSource', msg`UTM source`],
  ['$utmMedium', msg`UTM medium`],
  ['$utmCampaign', msg`UTM campaign`],
  ['$utmTerm', msg`UTM term`],
  ['$utmContent', msg`UTM content`],
  ['$pathname', msg`Page`],
  ['$hostname', msg`Host`],
  ['$country', msg`Country`],
  ['$region', msg`Region`],
  ['$city', msg`City`],
  ['$os', msg`OS`],
  ['$browser', msg`Browser`],
  ['$device', msg`Device`],
  ['$platform', msg`Platform`],
  ['$locale', msg`Language`],
  ['$browserVersion', msg`Browser version`],
  ['$osVersion', msg`OS version`],
  ['$screenSize', msg`Screen size`],
])

// Whether an answer counts by a property: one of pug's own, whose values say something of a group.
export const isDimension = (property: string) => NAMES.has(property)

const nameOf = (property: string) => {
  const name = NAMES.get(property)
  return name ? i18n._(name) : property.replace(/^\$/, '')
}

// The question each property answers. One a later server adds answers none, and is among all of them.
const HEADINGS = {
  sources: ['$referrerDomain', '$channel', '$utmSource', '$utmMedium', '$utmCampaign', '$utmTerm', '$utmContent'],
  pages: ['$pathname', '$hostname'],
  people: [
    '$country',
    '$region',
    '$city',
    '$os',
    '$browser',
    '$device',
    '$platform',
    '$locale',
    '$browserVersion',
    '$osVersion',
    '$screenSize',
  ],
}

// What a row calls a value. The empty one is of the events without the property.
export const labelOf = (property: string, value: string) => {
  if (value) return propertyValueLabel(property, value)
  return property === '$referrerDomain' ? t`No referrer` : t`Not set`
}

const rowsOf = ({ property, values }: DimensionChange, compared: boolean) => ({
  property,
  name: nameOf(property),
  values: values.map(change => ({
    value: change.value,
    label: labelOf(property, change.value),
    count: countOf(change),
    baseline: compared ? change.baseline : undefined,
  })),
})

export type PropertyRows = ReturnType<typeof rowsOf>

// Whether all of it moved alike: the lead is what moved least like the whole, so nothing else is further off.
const movedAlike = (observed: Observed) => {
  const { baseline, change, lead } = observed
  if (baseline === 0) return false
  if (!lead?.value) return true
  const asTheWhole = (countOf(observed) * lead.value.baseline) / baseline
  return Math.abs(countOf(lead.value) - asTheWhole) < Math.abs(change) / 10
}

// What to show of a finding: under each heading the property that says most, and every property for who wants more.
export const explainRows = (finding: Finding) => {
  const { observed } = finding
  const compared = weeksThatCount(finding).length > 0
  const all = (observed?.dimensions ?? [])
    // One that only the empty value has is one nobody has.
    .filter(({ values }) => values.some(({ value }) => value !== ''))
    .map(dimension => rowsOf(dimension, compared))
  const top = (properties: string[]) => {
    const rows = all.find(({ property }) => properties.includes(property))
    return rows && { ...rows, values: rows.values.slice(0, 3) }
  }
  return {
    groups: (['sources', 'pages', 'people'] as const).flatMap(heading => {
      const rows = top(HEADINGS[heading])
      return rows ? [{ heading, rows }] : []
    }),
    all,
    // Without a property to go by, nobody can tell.
    same: all.length > 0 && observed !== undefined && movedAlike(observed),
  }
}
