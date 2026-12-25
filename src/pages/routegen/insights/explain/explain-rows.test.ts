import { describe, expect, it } from 'vitest'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type FindingParts, findingOf, leftOut } from '@/test/findings-rpc'
import { explainRows } from './explain-rows'

const rowsOf = (dimensions: FindingParts['dimensions'], parts: Partial<FindingParts> = {}) =>
  explainRows(
    findingOf({
      from: new Date('2026-11-18T00:00:00+05:30'),
      to: new Date('2026-11-19T00:00:00+05:30'),
      count: 140,
      weeks: [54, 54, 54, 54],
      dimensions,
      ...parts,
    }),
  )

const labelsOf = ({ values }: { values: readonly { label: string }[] }) => values.map(({ label }) => label)

// What moved least like the whole comes first, as the server sends it.
const launch = {
  $country: { US: [60, 5], IN: [40, 30], DE: [12, 6], FR: [3, 2] },
  $referrerDomain: { 't.co': [72, 0.25], '': [64, 39], 'google.com': [9, 12], 'bing.com': [1, 2] },
  $os: { macOS: [53, 20] },
  $pathname: { '/': [126, 35], '/pricing': [20, 14] },
  $utmSource: { newsletter: [4, 1], '': [136, 53] },
} satisfies FindingParts['dimensions']

describe('the three headings', () => {
  it('has each with the first of its properties and the three values that moved most', () => {
    expect(rowsOf(launch).groups.map(({ heading, rows }) => [heading, rows.property, labelsOf(rows)])).toEqual([
      ['sources', '$referrerDomain', ['t.co', 'No referrer', 'google.com']],
      ['pages', '$pathname', ['/', '/pricing']],
      ['people', '$country', ['United States', 'India', 'Germany']],
    ])
  })

  it('has how many each value has, and how many the weeks before had on average', () => {
    expect(rowsOf(launch).groups[0].rows.values.slice(0, 2)).toEqual([
      { value: 't.co', label: 't.co', count: 72, baseline: 0.25 },
      { value: '', label: 'No referrer', count: 64, baseline: 39 },
    ])
  })

  it('counts events on a chart of events', () => {
    expect(rowsOf(launch, { aggregation: AggregationType.TOTAL }).groups[1].rows.values[0].count).toBe(126)
  })

  it('leaves out a heading none of whose properties anyone has', () => {
    const { groups } = rowsOf({ $os: { iOS: [90, 30] }, $pathname: { '': [140, 54] }, $hostname: { '': [140, 54] } })
    expect(groups.map(({ heading }) => heading)).toEqual(['people'])
  })

  // The server lists them last, so one is first under a heading only where nothing else is.
  it('has a version only where nothing else says who they are', () => {
    const versions = { $browserVersion: { '142.0': [0, 40], '143.0': [130, 0] } } satisfies FindingParts['dimensions']
    expect(rowsOf({ $os: { iOS: [90, 30] }, ...versions }).groups.map(({ rows }) => rows.property)).toEqual(['$os'])
    expect(rowsOf(versions).groups.map(({ rows }) => rows.property)).toEqual(['$browserVersion'])
  })
})

describe('every property', () => {
  it('has them in the order they came, by name, with every value sent', () => {
    expect(rowsOf(launch).all.map(rows => [rows.name, rows.values.length])).toEqual([
      ['Country', 4],
      ['Referrer', 4],
      ['OS', 1],
      ['Page', 2],
      ['UTM source', 2],
    ])
  })

  it('leaves out one nobody has', () => {
    expect(rowsOf({ $os: { iOS: [90, 30] }, $utmTerm: { '': [140, 54] } }).all.map(({ property }) => property)).toEqual(
      ['$os'],
    )
  })

  it('has one a later server added, under no heading', () => {
    const { all, groups } = rowsOf({ $connection: { '5g': [90, 30] } })
    expect(all.map(({ name }) => name)).toEqual(['connection'])
    expect(groups).toEqual([])
  })

  it('says a value nobody set is not set', () => {
    expect(labelsOf(rowsOf({ $city: { Pune: [90, 30], '': [50, 24] } }).all[0])).toEqual(['Pune', 'Not set'])
  })
})

describe('about the same everywhere', () => {
  const same = (parts: Partial<FindingParts>) =>
    rowsOf(launch, { count: 100, weeks: [200, 200, 200, 200], ...parts }).same

  it('is so where what moved least like the whole is off by under a tenth of the change', () => {
    // Of 100 that had 200, half are left: 50 of 100, and 59 is 9 off.
    expect(same({ lead: ['$country', 'IN', 59, 100] })).toBe(true)
    expect(same({ lead: ['$country', 'IN', 41, 100] })).toBe(true)
  })

  it('is not from a tenth on', () => {
    expect(same({ lead: ['$country', 'IN', 60, 100] })).toBe(false)
    expect(same({ lead: ['$country', 'IN', 40, 100] })).toBe(false)
  })

  it('is so where nothing stands out, as when all of it stops', () => {
    expect(same({ count: 0 })).toBe(true)
  })

  it('is not where there was nothing before, or nothing to compare with', () => {
    expect(same({ weeks: [0, 0, 0, 0] })).toBe(false)
    expect(same({ weeks: [leftOut.noDataYet] })).toBe(false)
  })

  // As for an event that a server sends without any.
  it('is not where no event has a property, and one is enough', () => {
    const halved = (values: Record<string, [number, number]>) =>
      rowsOf({ $referrerDomain: values }, { count: 100, weeks: [200, 200, 200, 200] }).same
    expect(halved({ '': [100, 200] })).toBe(false)
    expect(halved({ '': [50, 100], 't.co': [50, 100] })).toBe(true)
  })
})

it('has no earlier number where no week counts', () => {
  const { groups, all } = rowsOf(launch, { weeks: [leftOut.byNote(90), leftOut.noDataYet] })
  const baselines = [...groups.map(({ rows }) => rows), ...all].flatMap(({ values }) => values.map(v => v.baseline))
  expect(new Set(baselines)).toEqual(new Set([undefined]))
})
