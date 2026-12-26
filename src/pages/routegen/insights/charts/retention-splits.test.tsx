import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity, RetentionSeriesSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { captureElementToImage, ExportRefused } from '@/lib/capture-chart'
import { ScreenObserver, watchScreen } from '@/test/on-screen'
import { retentionBuckets } from './retention-buckets'
import { RetentionSplits } from './retention-splits'

const BROWSERS = ['Chrome', 'Safari', 'Firefox']

const day = (d: number) => new Date(Date.UTC(2026, 0, 1 + d))

// Nobody comes back, and a row has a cell for every day all the same. Only Firefox has a cohort a day: nearly all the
// cells are in its table, which no test draws.
const splits = (days: number) => {
  const cohorts = Array.from({ length: days }, (_, d) => ({ cohort: day(d).toISOString(), cohortSize: 10 }))
  const seriesList = [cohorts.slice(-2), cohorts.slice(-2), cohorts].map(each =>
    create(RetentionSeriesSchema, { cohorts: each }),
  )
  return (
    <RetentionSplits
      seriesList={seriesList}
      labels={BROWSERS}
      buckets={retentionBuckets(seriesList[2].cohorts, Granularity.DAY, 'UTC', { from: day(0), to: day(days) })}
      granularity={Granularity.DAY}
      timeZone="UTC"
    />
  )
}

// How many rows each table has. One that waits has a single row, the block in its place.
const rows = (container: HTMLElement) => [...container.querySelectorAll('tbody')].map(body => body.childElementCount)

const scrollToNext = () => [...ScreenObserver.watching][0].report(true)

beforeEach(watchScreen)
afterEach(() => vi.unstubAllGlobals())

it('draws the table of every split at once while they are small', () => {
  const { container } = render(splits(5))
  expect(rows(container)).toEqual([2, 2, 5])
})

// 112 days are 12,544 cells.
describe('splits with too many cells to draw at once', () => {
  it('draw the first table, and each other once the page is near it', () => {
    const { container } = render(splits(112))
    expect(rows(container)).toEqual([2, 1, 1])
    scrollToNext()
    expect(rows(container)).toEqual([2, 2, 1])
  })

  // It is pressed in the filters above, and would draw them all.
  it('take no notice of Tab', () => {
    const { container } = render(splits(112))
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(rows(container)).toEqual([2, 1, 1])
  })

  it('start over with each answer', () => {
    const { container, rerender } = render(splits(112))
    scrollToNext()
    expect(rows(container)).toEqual([2, 2, 1])
    rerender(splits(113))
    expect(rows(container)).toEqual([2, 1, 1])
  })

  it('are refused as a picture, which would have tables missing', async () => {
    const { container } = render(splits(112))
    await expect(captureElementToImage(container)).rejects.toBeInstanceOf(ExportRefused)
  })

  it('say on paper which tables are missing', () => {
    render(splits(112))
    expect(screen.getAllByText('Not loaded yet. Scroll to it, then print again.')).toHaveLength(2)
  })
})
