import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ColumnsMenu } from './columns-menu'
import type { RetentionDays } from './retention-days'

const { HOUR, DAY, WEEK, MONTH } = Granularity
type Rest = Partial<Omit<Parameters<typeof ColumnsMenu>[0], 'value' | 'onChange'>>

// Opened on ranges in the form of an address, and kept by a form as the page and the tile editor keep theirs.
const open = (
  ranges: [number, number][] = [],
  { rest = {}, rollingDays = false }: { rest?: Rest; rollingDays?: boolean } = {},
) => {
  const seen: RetentionDays[] = []
  const Form = () => {
    const [days, setDays] = useState<RetentionDays>({
      rollingDays,
      dayRanges: ranges.map(([firstDay, lastDay]) => ({ firstDay, lastDay })),
    })
    seen.push(days)
    return (
      <ColumnsMenu
        value={days}
        onChange={patch => setDays(last => ({ ...last, ...patch }))}
        isOpenEnded={false}
        granularity={DAY}
        {...rest}
      />
    )
  }
  render(<Form />)
  fireEvent.click(chip())
  return () => seen.at(-1)?.dayRanges.map(({ firstDay, lastDay }) => [firstDay, lastDay])
}

const chip = () => screen.getByText('columns').closest('button') as HTMLElement
const chosen = () => chip().textContent?.slice('columns'.length)
const choice = (name: string) => screen.getByRole('button', { name })
const pressed = () => screen.getAllByRole('button', { pressed: true }).map(({ textContent }) => textContent)
const field = (range: string, name: string) =>
  within(screen.getByRole('group', { name: range })).getByRole<HTMLInputElement>('textbox', { name })
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } })

describe('the chip', () => {
  it.each([
    [HOUR, 'Each hour'],
    [DAY, 'Each day'],
    [WEEK, 'Each week'],
    [MONTH, 'Each month'],
  ])('names a column for each of the rows, for granularity %s', (granularity, name) => {
    open([], { rest: { granularity } })
    expect(chosen()).toBe(name)
    expect(pressed()).toEqual(['A calendar day', name])
  })

  it('says what was chosen instead', () => {
    open([[1, 3]], { rollingDays: true })
    expect(chosen()).toBe('24-hour days, 1 range')
    fireEvent.click(choice('Add days'))
    expect(chosen()).toBe('24-hour days, 2 ranges')
    fireEvent.click(choice('A calendar day'))
    expect(chosen()).toBe('2 ranges')
  })
})

describe('a set of ranges', () => {
  it('fills in all of them, until each day is chosen again', () => {
    const ranges = open()
    fireEvent.click(choice('Days 1–3, 4–7, 8–14, 15–30'))
    expect(ranges()).toEqual([
      [1, 3],
      [4, 7],
      [8, 14],
      [15, 30],
    ])
    fireEvent.click(choice('First 7, 30 and 90 days'))
    expect(ranges()).toEqual([
      [0, 6],
      [0, 29],
      [0, 89],
    ])
    expect(pressed()).toEqual(['A calendar day', 'First 7, 30 and 90 days'])
    fireEvent.click(choice('Each day'))
    expect(ranges()).toEqual([])
  })

  it('is no longer the one chosen once a day of it is another', () => {
    open([
      [0, 6],
      [0, 29],
      [0, 89],
    ])
    expect(pressed()).toEqual(['A calendar day', 'First 7, 30 and 90 days'])
    type(field('Days 0–89', 'Last day'), '59')
    expect(pressed()).toEqual(['A calendar day'])
  })
})

describe('one range', () => {
  // A 14 begins as a 1.
  it('goes along with what is typed as long as it is a range', () => {
    const ranges = open([[1, 3]])
    const last = field('Days 1–3', 'Last day')
    type(last, '1')
    expect(ranges()).toEqual([[1, 1]])
    type(last, '14')
    expect(ranges()).toEqual([[1, 14]])
    expect(last.value).toBe('14')
  })

  it('waits for the end of a day before its other end gives way', () => {
    const ranges = open([[4, 7]])
    const first = field('Days 4–7', 'First day')
    type(first, '10')
    expect([first.value, ranges()]).toEqual(['10', [[4, 7]]])
    fireEvent.blur(first)
    expect(ranges()).toEqual([[10, 10]])

    const last = field('Day 10', 'Last day')
    type(last, '2')
    // This one ends a word in an input method.
    fireEvent.keyDown(last, { key: 'Enter', isComposing: true })
    expect(ranges()).toEqual([[10, 10]])
    fireEvent.keyDown(last, { key: 'Enter' })
    expect(ranges()).toEqual([[2, 2]])
  })

  it('has its day again where nothing or no day was typed', () => {
    const ranges = open([[1, 3]])
    const last = field('Days 1–3', 'Last day')
    for (const text of ['', 'week', '-4']) {
      type(last, text)
      expect(last.value).toBe(text)
      fireEvent.blur(last)
      expect([last.value, ranges()]).toEqual(['3', [[1, 3]]])
    }
    type(last, '9999')
    fireEvent.blur(last)
    expect([last.value, ranges()]).toEqual(['730', [[1, 730]]])
  })

  it('goes, and leaves the focus on the button that adds one', async () => {
    const ranges = open([
      [1, 3],
      [4, 7],
    ])
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Days 1–3' })).getByRole('button', { name: 'Remove these days' }),
    )
    expect(ranges()).toEqual([[4, 7]])
    await waitFor(() => expect(document.activeElement).toBe(choice('Add days')))
  })

  it('is added up to as many as the server takes', () => {
    const ranges = open(Array.from({ length: 19 }, (_, n) => [n, n]))
    const add = choice('Add days') as HTMLButtonElement
    fireEvent.click(add)
    expect(ranges()?.at(-1)).toEqual([19, 19])
    expect(add.disabled).toBe(true)
  })
})

describe('what does not go together', () => {
  const YEARS = { from: new Date('2025-01-01T00:00:00Z'), to: new Date('2026-12-26T00:00:00Z') }
  const isOff = (name: string) => choice(name).getAttribute('aria-disabled') === 'true'

  it('is a range with who came back then or later', () => {
    const ranges = open([], { rest: { isOpenEnded: true } })
    for (const name of ['Days 1–3, 4–7, 8–14, 15–30', 'First 7, 30 and 90 days']) {
      expect(isOff(name)).toBe(true)
      fireEvent.click(choice(name))
    }
    expect((choice('Add days') as HTMLButtonElement).disabled).toBe(true)
    expect(ranges()).toEqual([])
    expect(isOff('24 hours')).toBe(false)
  })

  it('is a day of 24 hours with dates that have no room for a row for each, but for ranges', () => {
    open([], { rest: { timeRange: YEARS, granularity: WEEK } })
    expect(isOff('24 hours')).toBe(true)
    fireEvent.click(choice('24 hours'))
    expect(chosen()).toBe('Each week')
    fireEvent.click(choice('First 7, 30 and 90 days'))
    expect(isOff('24 hours')).toBe(false)
    fireEvent.click(choice('24 hours'))
    expect(chosen()).toBe('24-hour days, 3 ranges')
  })
})
