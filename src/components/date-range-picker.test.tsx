import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openIn } from '@/test/speak'
import { speakTestLanguage, wide } from '@/test/test-language'
import { DateRangePicker } from './date-range-picker'

// Friday, November 20, 2026. The calendar opens on November and December, and later days can't be picked.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 20, 12))
})

afterEach(() => {
  vi.useRealTimers()
})

const openOn = (dayLabel: string, onChange = vi.fn()) => {
  render(<DateRangePicker value={undefined} onChange={onChange} allowUnset />)
  fireEvent.click(screen.getByRole('button', { name: /All time/ }))
  act(() => screen.getByRole('button', { name: dayLabel }).focus())
}

// The element the browser has the focus on, which is what Enter and a screen reader act on.
const focused = () => document.activeElement as HTMLElement
const press = (key: string) => fireEvent.keyDown(focused(), { key })

describe('date range picker keys', () => {
  it('move the focus to the day they lead to', () => {
    openOn('Wednesday, November 4th, 2026')
    const steps = [
      ['ArrowRight', 'Thursday, November 5th, 2026'],
      ['ArrowDown', 'Thursday, November 12th, 2026'],
      ['ArrowLeft', 'Wednesday, November 11th, 2026'],
      ['ArrowUp', 'Wednesday, November 4th, 2026'],
      ['Home', 'Sunday, November 1st, 2026'],
      ['ArrowLeft', 'Saturday, October 31st, 2026'],
      ['ArrowRight', 'Sunday, November 1st, 2026'],
      ['End', 'Saturday, November 7th, 2026'],
      ['PageUp', 'Wednesday, October 7th, 2026'],
      ['PageDown', 'Saturday, November 7th, 2026'],
    ]

    const reached = steps.map(([key]) => {
      press(key)
      return [key, focused().getAttribute('aria-label')]
    })

    expect(reached).toEqual(steps)
  })

  // Enter on a focused button is a click, which happy-dom leaves to the test.
  it('pick both ends of a range', () => {
    const onChange = vi.fn()
    openOn('Wednesday, November 4th, 2026', onChange)

    press('ArrowRight')
    fireEvent.click(focused())
    press('ArrowDown')
    fireEvent.click(focused())

    expect(onChange.mock.calls).toEqual([
      [{ from: new Date(2026, 10, 5), to: new Date(2026, 10, 12, 23, 59, 59, 999) }],
    ])
  })
})

it('hands back a preset by its English name in any language', () => {
  speakTestLanguage()
  const onChange = vi.fn()
  render(<DateRangePicker value={undefined} onChange={onChange} allowUnset />)
  fireEvent.click(screen.getByText(wide('All time')))
  fireEvent.click(screen.getByText(wide('Last 7 days')))
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ label: 'Last 7 days' }))
})

it('has its calendar in the language chosen', async () => {
  await openIn('ru')
  const { DateRangePicker: Picker } = await import('./date-range-picker')
  render(<Picker value={undefined} onChange={vi.fn()} allowUnset />)
  fireEvent.click(screen.getByRole('button', { name: /За всё время/ }))
  expect(screen.getByText('Ноябрь 2026 г.')).toBeTruthy()
  expect(screen.getByRole('button', { name: /среда, 4 ноября/ })).toBeTruthy()
})
