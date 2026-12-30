import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  AggregationType,
  InsightQuerySpecSchema,
  InsightType,
  WeekdayHourResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { getSeriesColor } from '@/lib/event-colors'
import { EIGHT_WEEKS, type WeekdayHourAnswer, weekOf } from '@/test/weekday-hour-answers'
import { WeekdayHourGrid } from './weekday-hour-grid'

const VISITORS = {
  insightType: InsightType.WEEKDAY_HOUR,
  events: [{ event: { kind: 'page_view' }, aggregation: AggregationType.UNIQUE_USERS }],
}

const draw = (answer: WeekdayHourAnswer, spec: object = VISITORS) =>
  render(
    <WeekdayHourGrid result={create(WeekdayHourResultSchema, answer)} spec={create(InsightQuerySpecSchema, spec)} />,
  )

// The first row names the hours.
const days = () => screen.getAllByRole('row').slice(1)
const square = (weekday: number, hour: number) => within(days()[weekday - 1]).getAllByRole('gridcell')[hour]
const shadeOf = (cell: HTMLElement) => cell.style.getPropertyValue('--shade')
const press = (key: string, options = {}) => fireEvent.keyDown(document.activeElement as Element, { key, ...options })

describe('the squares of a week', () => {
  it('are a row of 24 for each day, from Monday', () => {
    draw(EIGHT_WEEKS)
    expect(days().map(day => within(day).getByRole('rowheader').textContent)).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
    ])
    for (const day of days()) expect(within(day).getAllByRole('gridcell')).toHaveLength(24)
  })

  it('take as much of the colour of the event as their hour is busy', () => {
    draw(EIGHT_WEEKS)
    expect(screen.getByRole('grid').style.getPropertyValue('--event')).toBe(getSeriesColor('page_view').line)
    expect(shadeOf(square(7, 1))).toBe('100%')
    expect(shadeOf(square(2, 11))).toBe('6%')
  })

  it('say their number to a screen reader, under the name of their hour', () => {
    draw(EIGHT_WEEKS)
    expect(square(7, 1).textContent).toBe('199')
    expect(square(2, 11).textContent).toBe('59')
    expect(screen.getAllByRole('columnheader')[1 + 18].getAttribute('aria-label')).toBe('18:00')
  })

  it('name every third hour under them', () => {
    draw(EIGHT_WEEKS)
    const shown = screen.getAllByRole('columnheader').map(({ textContent }) => textContent)
    expect(shown.filter(Boolean)).toEqual(['00', '03', '06', '09', '12', '15', '18', '21'])
  })

  it('have the figures over them, with the name of the event', () => {
    draw(EIGHT_WEEKS)
    expect(screen.getByText('page_view')).toBeTruthy()
    expect(screen.getByText('Sunday, 01:00 (199)')).toBeTruthy()
  })

  it('are of any event where none is named', () => {
    draw(EIGHT_WEEKS, { ...VISITORS, events: [{ event: {} }] })
    expect(screen.getByText('Any event')).toBeTruthy()
  })
})

describe('the card of a square', () => {
  it('opens under the pointer, and goes with it', () => {
    draw(EIGHT_WEEKS)
    fireEvent.pointerOver(square(6, 18))
    expect(screen.getByText('Saturday, 18:00 to 19:00')).toBeTruthy()
    expect(screen.getByText('Unique users').nextSibling?.textContent).toBe('118')
    expect(screen.getByText('Average of').nextSibling?.textContent).toBe('8 such hours')

    fireEvent.pointerLeave(screen.getByRole('grid'))
    expect(screen.queryByText('Saturday, 18:00 to 19:00')).toBeNull()
  })

  it('names the count that the chart shows', () => {
    draw(EIGHT_WEEKS, { ...VISITORS, events: [{ event: { kind: 'page_view' } }] })
    fireEvent.pointerOver(square(1, 0))
    expect(screen.getByText('Total events')).toBeTruthy()
  })

  it('says when the time range has no such hour', () => {
    draw(weekOf((weekday, hour) => (weekday === 3 && hour === 4 ? undefined : 10)))
    expect(shadeOf(square(3, 4))).toBe('')
    fireEvent.pointerOver(square(3, 4))
    expect(screen.getByText('Wednesday, 04:00 to 05:00')).toBeTruthy()
    expect(screen.getAllByText('No full hour in this time range')).toHaveLength(2)
    expect(screen.queryByText('Average of')).toBeNull()
  })

  it('says one hour as one', () => {
    draw(
      weekOf(
        () => 10,
        () => 1,
      ),
    )
    fireEvent.pointerOver(square(1, 0))
    expect(screen.getByText('1 such hour')).toBeTruthy()
  })
})

describe('from the keyboard', () => {
  it('is one stop, and the arrows go from square to square', () => {
    draw(EIGHT_WEEKS)
    const stops = () => screen.getAllByRole('gridcell').filter(cell => cell.tabIndex === 0)
    expect(stops()).toEqual([square(1, 0)])

    act(() => square(1, 0).focus())
    expect(screen.getByText('Monday, 00:00 to 01:00')).toBeTruthy()
    press('ArrowRight')
    press('ArrowDown')
    expect(document.activeElement).toBe(square(2, 1))
    expect(screen.getByText('Tuesday, 01:00 to 02:00')).toBeTruthy()
    expect(stops()).toEqual([square(2, 1)])

    press('ArrowLeft')
    press('ArrowUp')
    expect(document.activeElement).toBe(square(1, 0))
  })

  it('stays on the week at its edges', () => {
    draw(EIGHT_WEEKS)
    act(() => square(1, 0).focus())
    press('ArrowLeft')
    press('ArrowUp')
    expect(document.activeElement).toBe(square(1, 0))
    press('End')
    press('ArrowRight')
    expect(document.activeElement).toBe(square(1, 23))
    press('End', { ctrlKey: true })
    press('ArrowDown')
    expect(document.activeElement).toBe(square(7, 23))
    press('Home')
    expect(document.activeElement).toBe(square(7, 0))
    press('Home', { ctrlKey: true })
    expect(document.activeElement).toBe(square(1, 0))
  })

  it('leaves the page its other keys', () => {
    draw(EIGHT_WEEKS)
    act(() => square(1, 0).focus())
    expect(press('ArrowRight')).toBe(false)
    expect(press('PageDown')).toBe(true)
  })

  it('goes back to the focused square once the pointer is gone', () => {
    draw(EIGHT_WEEKS)
    act(() => square(1, 5).focus())
    fireEvent.pointerOver(square(6, 18))
    expect(screen.queryByText('Monday, 05:00 to 06:00')).toBeNull()
    fireEvent.pointerLeave(screen.getByRole('grid'))
    expect(screen.getByText('Monday, 05:00 to 06:00')).toBeTruthy()

    act(() => square(1, 5).blur())
    expect(screen.queryByText('Monday, 05:00 to 06:00')).toBeNull()
  })
})

it('has its figures whole, however narrow it is', () => {
  draw(EIGHT_WEEKS)
  expect(screen.getByText('busiest').closest('.truncate')).toBeNull()
})

it('keeps the dot between two figures beside the first', () => {
  draw(EIGHT_WEEKS)
  const figures = ['busiest', 'quietest'].map(label => screen.getByText(label).closest('.inline-block')?.textContent)
  expect(figures).toEqual(['busiestSunday, 01:00 (199)\u00a0·', 'quietestTuesday, 11:00 (59)'])
})
