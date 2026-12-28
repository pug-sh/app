import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { atom } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { AggregationType, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry, type EventFilterEntry, useEventFilters } from '@/hooks/use-event-filters'
import { speak } from '@/test/speak'
import { parseSpecRetention } from './retention-options'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({}) }
})

const { InsightsRowAggregationControls } = await import('./controls')

const { TOTAL, SUM, AVG, PERCENTILE, TRIMMED_AVG, DISTINCT, STDDEV } = AggregationType

const SCHEMA = create(GetFilterSchemaResponseSchema, {
  customPropertyKeys: [
    { name: 'amount', valueType: PropertyValueType.FLOAT },
    { name: 'coupon', valueType: PropertyValueType.STRING },
  ],
})

let row: EventFilterEntry
const optionsAtom = atom(parseSpecRetention())

// The controls of the last row.
const Row = ({ insightType = InsightType.TRENDS, start }: { insightType?: InsightType; start: EventFilterEntry[] }) => {
  const { entries, filtersAtom, setAggregation, setAggregationProperty } = useEventFilters(start)
  row = entries[entries.length - 1]
  return (
    <InsightsRowAggregationControls
      insightType={insightType}
      entry={row}
      rowSchema={SCHEMA}
      rowSchemaError={null}
      filtersAtom={filtersAtom}
      optionsAtom={optionsAtom}
      setAggregation={setAggregation}
      setAggregationProperty={setAggregationProperty}
    />
  )
}

const open = (aggregation?: AggregationType, aggregationProperty?: string, percentile?: number) =>
  render(<Row start={[createEntry('purchase', { aggregation, aggregationProperty, percentile })]} />)
const chip = (name: string | RegExp) => screen.getByRole('button', { name })
const measureTo = (measure: string) => {
  fireEvent.click(chip(/^measure/))
  fireEvent.click(within(screen.getByRole('dialog')).getByText(measure))
}
const measured = () => [row.aggregation, row.aggregationProperty, row.percentile]

describe('the measure of an event', () => {
  it('is picked from two groups, two of them with a hint', () => {
    open()
    fireEvent.click(chip('measure Total events'))
    const under = (heading: string) =>
      within(screen.getByRole('group', { name: heading }))
        .getAllByRole('button')
        .map(({ textContent }) => textContent)
    expect(under('Events and people')).toEqual(['Total events', 'Unique users', 'Avg per user'])
    expect(under('Of a property')).toEqual([
      'Sum',
      'Average',
      'Average without extremesLeaves out the lowest and highest 5%',
      'Median',
      'Percentile',
      'Min',
      'Max',
      'Most common value',
      'Different values',
      'Standard deviationHow far values usually are from the average',
    ])
  })

  it('says which one the row has, a median by its own name', () => {
    const { unmount } = open(PERCENTILE, 'amount', 50)
    expect(chip('measure Median')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^percentile/ })).toBeNull()
    unmount()

    open(PERCENTILE, 'amount', 95)
    expect(chip('measure Percentile')).toBeTruthy()
    expect(chip('percentile 95th')).toBeTruthy()
    // As the plan's picture has them.
    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual([
      'measurePercentile',
      'percentile95th',
      'propertyamount',
    ])
  })

  it('keeps the percentile of a row whose measure is picked again', () => {
    open(PERCENTILE, 'amount', 95)
    measureTo('Percentile')
    expect(measured()).toEqual([PERCENTILE, 'amount', 95])
    measureTo('Median')
    expect(measured()).toEqual([PERCENTILE, 'amount', 50])
    measureTo('Percentile')
    expect(measured()).toEqual([PERCENTILE, 'amount', 90])
    measureTo('Standard deviation')
    expect(measured()).toEqual([STDDEV, 'amount', undefined])
  })

  it('asks for a number, or for any property where it counts different values', () => {
    open(TRIMMED_AVG)
    expect(chip('property Select numeric property')).toBeTruthy()
    measureTo('Different values')
    fireEvent.click(chip('property Select property'))
    expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toHaveLength(2)
  })

  it('lets go of a property without numbers once it needs them', () => {
    const { unmount } = open(DISTINCT, 'coupon')
    measureTo('Average')
    expect(measured()).toEqual([AVG, '', undefined])
    unmount()

    open(DISTINCT, 'amount')
    measureTo('Average')
    expect(measured()).toEqual([AVG, 'amount', undefined])
  })

  it.each([
    ['lets go of a property without numbers', DISTINCT, 'coupon', ''],
    ['keeps one with numbers', DISTINCT, 'amount', 'amount'],
    ['keeps one that is in no list, where the row was a sum before', SUM, 'seats', 'seats'],
  ])('%s once a retention adds it up', (_, aggregation, before, after) => {
    const purchase = createEntry('purchase', { aggregation, aggregationProperty: before })
    render(<Row insightType={InsightType.RETENTION} start={[createEntry('signup'), purchase]} />)
    measureTo('Sum per person')
    expect(measured()).toEqual([SUM, after, undefined])
  })

  // One saved before may be of a person, or not sent for a while. It stays until another is picked.
  it('keeps a property that is in no list where both measures need numbers', () => {
    open(SUM, 'seats')
    measureTo('Average')
    expect(measured()).toEqual([AVG, 'seats', undefined])
    measureTo('Total events')
    expect(measured()).toEqual([TOTAL, '', undefined])
  })
})

describe('which percentile', () => {
  const list = () => within(screen.getByRole('dialog'))
  const offered = () =>
    list()
      .getAllByRole('button')
      .map(({ textContent }) => textContent)
  const field = () => list().getByRole('textbox', { name: 'Other, 1 to 99.9' }) as HTMLInputElement
  const type = (text: string) => fireEvent.change(field(), { target: { value: text } })

  beforeEach(() => {
    open(PERCENTILE, 'amount', 90)
    fireEvent.click(chip('percentile 90th'))
  })

  it('is one of four', () => {
    expect(offered()).toEqual(['75th', '90th', '95th', '99th'])
    fireEvent.click(list().getByRole('button', { name: '99th' }))
    expect(measured()).toEqual([PERCENTILE, 'amount', 99])
    expect(chip('percentile 99th')).toBeTruthy()
  })

  it.each([
    ['99.5', 99.5, '99.5th'],
    ['1', 1, '1st'],
    ['99,9', 99.9, '99.9th'],
    [' 62 % ', 62, '62nd'],
    ['９３', 93, '93rd'],
  ])('is any other, typed as %s', (text, percentile, label) => {
    type(text)
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(measured()).toEqual([PERCENTILE, 'amount', percentile])
    fireEvent.click(chip(`percentile ${label}`))
    expect(offered()).toContain(label)
  })

  // A mouse leaves the field first. Were the number taken then, the list would close under the click.
  it('is the one clicked and not the number typed before', () => {
    type('97')
    const other = list().getByRole('button', { name: '75th' })
    fireEvent.blur(field(), { relatedTarget: other })
    expect(row.percentile).toBe(90)
    fireEvent.click(other)
    expect(row.percentile).toBe(75)
  })

  // A tap leaves the field only as the list closes.
  it.each([
    ['75th', 75],
    ['90th', 90],
  ])('is %s where that is tapped, and not the number typed before', async (name, percentile) => {
    act(() => field().focus())
    type('97')
    fireEvent.click(list().getByRole('button', { name }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(row.percentile).toBe(percentile)
  })

  it('is taken when the field is left too', () => {
    type('97')
    expect(row.percentile).toBe(90)
    fireEvent.blur(field())
    expect(row.percentile).toBe(97)
  })

  // A press on the chip leaves the field first. Had that closed the list, the click would open it again.
  it('stays in its list when the field is left, for the chip to close', async () => {
    type('97')
    fireEvent.blur(field())
    fireEvent.click(chip('percentile 97th'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  // As where a finger taps beside it.
  it('is taken where the list closes before the field is left', async () => {
    act(() => field().focus())
    type('97')
    fireEvent.click(chip('percentile 90th'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(row.percentile).toBe(97)
  })

  it.each(['0', '0.99', '99.91', '100', '-5', 'most'])('is never %s, which the field marks', text => {
    type(text)
    expect(field().getAttribute('aria-invalid')).toBe('true')
    fireEvent.keyDown(field(), { key: 'Enter' })
    // Still there, to be put right.
    expect(screen.getByRole('dialog').hasAttribute('data-open')).toBe(true)
    fireEvent.blur(field())
    expect(measured()).toEqual([PERCENTILE, 'amount', 90])
    expect(field().value).toBe(text)
    type('')
    expect(field().getAttribute('aria-invalid')).toBe('false')
  })

  it('is left as it was with Escape', async () => {
    act(() => field().focus())
    type('97')
    fireEvent.keyDown(field(), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(row.percentile).toBe(90)
  })

  it('waits for an input method to finish', () => {
    type('97')
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })
    expect(row.percentile).toBe(90)
    // It has a use of its own for Escape: to take back what it was about to write.
    fireEvent.compositionStart(field())
    fireEvent.keyDown(field(), { key: 'Escape', isComposing: true })
    expect(field().value).toBe('97')
  })

  it('is the median at 50, which has its own name', () => {
    type('50')
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(chip('measure Median')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^percentile/ })).toBeNull()
  })
})

it('writes a percentile and its limits as the language does', () => {
  speak('ru')
  open(PERCENTILE, 'amount', 99.5)
  const [, percentile] = screen.getAllByRole('button')
  expect(percentile.textContent).toContain('99,5')
  fireEvent.click(percentile)
  expect(screen.getByRole('textbox', { name: /99,9/ })).toBeTruthy()
})
