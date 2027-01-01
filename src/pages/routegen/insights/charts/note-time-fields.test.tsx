import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openIn } from '@/test/speak'
import { inZone, inZoneAsync } from '@/test/timezone'
import type { NoteTime } from './note-ranges'
import { NoteTimeFields } from './note-time-fields'

const IST = 'Asia/Kolkata'
const HAVANA = 'America/Havana'

type Ends = { start: string; end?: string; ongoing?: boolean }

// What the fields were last left at, and how many times they changed it.
let time: NoteTime & { ongoing: boolean }
let changes = 0
function Fields({ from, timeZone, checked }: { from: typeof time; timeZone: string; checked: boolean }) {
  const [current, setCurrent] = useState(from)
  time = current
  return (
    <NoteTimeFields
      {...current}
      timeZone={timeZone}
      checked={checked}
      onChange={changed => {
        changes++
        setCurrent(last => ({ ...last, ...changed }))
      }}
    />
  )
}
const draw = ({ start, end, ongoing = false }: Ends, timeZone = 'UTC', checked = false) => {
  changes = 0
  const from = { start: new Date(start), end: end ? new Date(end) : undefined, ongoing }
  const page = (isChecked: boolean) => <Fields from={from} timeZone={timeZone} checked={isChecked} />
  const { rerender } = render(page(checked))
  return { check: () => rerender(page(true)) }
}
const iso = (date?: Date) => date?.toISOString().replace(':00.000Z', 'Z')
const left = () => ({ start: iso(time.start), end: iso(time.end), ongoing: time.ongoing })

type Row = 'Start' | 'End'
const day = (row: Row) => screen.getByRole('button', { name: new RegExp(`^${row} date: `) })
const clock = (row: Row) => screen.queryByLabelText<HTMLInputElement>(`${row} time`)
// What a row shows: its day, and its time when it has one.
const shows = (row: Row) => [day(row).textContent, ...(clock(row) ? [clock(row)?.value] : [])]
const button = (name: string) => screen.queryByRole('button', { name })
const press = (name: string) => fireEvent.click(button(name) as HTMLElement)
const type = (row: Row, value: string) => fireEvent.change(clock(row) as HTMLElement, { target: { value } })
const alert = () => screen.queryByRole('alert')?.textContent
// The line under the end: the length it shows, and what a screen reader is told as it changes.
const lengthShown = () => screen.getByRole('status').querySelector('[aria-hidden]')?.textContent ?? ''
const toldOfLength = () => screen.getByRole('status').querySelector(':not([aria-hidden])')?.textContent

const openCalendar = async (row: Row) => {
  fireEvent.click(day(row))
  return within(await screen.findByRole('dialog', { name: `${row} date` }))
}
const isOn = (name: RegExp) => waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(name))
const pick = async (row: Row, name: RegExp) => {
  const calendar = await openCalendar(row)
  fireEvent.click(calendar.getByRole('button', { name }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-16T09:00:40Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe("the project's clock", () => {
  it("the pickers show the project's clock", () => {
    inZone('America/New_York', () => {
      draw({ start: '2026-12-03T03:30Z', end: '2026-12-03T19:45Z' }, IST)
      // Still Dec 2 in New York, and Dec 4 in Kolkata by the end.
      expect([shows('Start'), shows('End')]).toEqual([
        ['Dec 3', '09:00'],
        ['Dec 4', '01:15'],
      ])
    })
  })

  it('picks a day of its calendar, at the time it had', async () => {
    await inZoneAsync('America/New_York', async () => {
      draw({ start: '2026-12-03T03:30Z' }, IST)
      await pick('Start', /December 8th, 2026/)
      expect(left().start).toBe('2026-12-08T03:30Z')
      expect(shows('Start')).toEqual(['Dec 8', '09:00'])
    })
  })

  it('takes a time of its clock, to the minute', () => {
    draw({ start: '2026-12-03T03:30:25.500Z', end: '2026-12-03T06:30Z' }, IST)
    type('Start', '09:45')
    type('End', '18:20')
    expect(left()).toEqual({ start: '2026-12-03T04:15Z', end: '2026-12-03T12:50Z', ongoing: false })
  })

  it.each<[Row, RegExp]>([
    ['Start', /November 30th, 2026, selected/],
    ['End', /December 2nd, 2026, selected/],
  ])('opens the calendar on the day it has: %s', async (row, name) => {
    draw({ start: '2026-11-29T20:00Z', end: '2026-12-02T06:30Z' }, IST)
    await openCalendar(row)
    await isOn(name)
  })

  it('goes through its days with the arrow keys', async () => {
    draw({ start: '2026-12-03T03:30Z' }, IST)
    await openCalendar('Start')
    const key = (name: string) => fireEvent.keyDown(document.activeElement as Element, { key: name })
    await isOn(/December 3rd/)

    key('ArrowRight')
    await isOn(/December 4th/)
    key('ArrowDown')
    await isOn(/December 11th/)
    // To both ends of its week, which starts on Monday as the chart's do.
    key('End')
    await isOn(/Sunday, December 13th/)
    key('Home')
    await isOn(/Monday, December 7th/)

    fireEvent.click(document.activeElement as Element)
    expect(left().start).toBe('2026-12-07T03:30Z')
  })

  it('keeps the focus on its day as the form is drawn anew', async () => {
    const { check } = draw({ start: '2026-12-03T03:30Z' }, IST)
    await openCalendar('Start')
    await isOn(/December 3rd/)
    const focused = document.activeElement

    check()

    expect(document.activeElement).toBe(focused)
  })

  it("has no day before the start's for the end", async () => {
    draw({ start: '2026-12-03T20:00Z', end: '2026-12-08T06:30Z' }, IST)
    const calendar = await openCalendar('End')
    const isOff = (name: RegExp) => calendar.getByRole<HTMLButtonElement>('button', { name }).disabled
    // In Kolkata it starts on Dec 4.
    expect([isOff(/December 3rd/), isOff(/December 4th/)]).toEqual([true, false])
  })

  it('opens where an end can be picked, for one before the start', async () => {
    draw({ start: '2026-12-03T03:30Z', end: '2026-11-20T03:30Z' }, IST)
    const calendar = await openCalendar('End')
    expect(calendar.getByRole('status').textContent).toBe('December 2026')
    await isOn(/December/)
  })
})

// Stored, a range of whole days ends as the day after its last one starts.
describe('whole days', () => {
  const WEEK: Ends = { start: '2026-12-02T18:30Z', end: '2026-12-09T18:30Z' }

  it('show the last day of the range, and no times', () => {
    draw(WEEK, IST)
    expect([shows('Start'), shows('End')]).toEqual([['Dec 3'], ['Dec 9']])
  })

  it('run through the day picked as the last', async () => {
    draw(WEEK, IST)
    await pick('End', /December 12th, 2026/)
    expect(left().end).toBe('2026-12-12T18:30Z')
    expect(shows('End')).toEqual(['Dec 12'])
  })

  it('can be a single day', async () => {
    draw(WEEK, IST)
    await pick('End', /December 3rd, 2026/)
    expect(left().end).toBe('2026-12-03T18:30Z')
    expect(alert()).toBeUndefined()
  })

  // On March 8 the clocks of Havana go from midnight to 01:00.
  it('have a day without a midnight from its first hour', async () => {
    await inZoneAsync(HAVANA, async () => {
      draw({ start: '2026-03-03T05:00Z', end: '2026-03-06T05:00Z' }, HAVANA)
      await pick('End', /March 8th, 2026/)
      await pick('Start', /March 8th, 2026/)
      expect(left()).toEqual({ start: '2026-03-08T05:00Z', end: '2026-03-09T04:00Z', ongoing: false })
      expect([shows('Start'), shows('End')]).toEqual([['Mar 8'], ['Mar 8']])

      await pick('Start', /March 5th, 2026/)
      expect(left().start).toBe('2026-03-05T05:00Z')
      expect(shows('Start')).toEqual(['Mar 5'])
    })
  })

  it('are what a day without a midnight is given by "Add an end"', () => {
    draw({ start: '2026-03-08T05:00Z' }, HAVANA)
    press('Add an end')
    expect([shows('Start'), shows('End')]).toEqual([['Mar 8'], ['Mar 8']])
  })

  it('give way to the times on request, and change nothing by it', () => {
    draw(WEEK, IST)
    press('Add a time')
    expect([shows('Start'), shows('End')]).toEqual([
      ['Dec 3', '00:00'],
      ['Dec 10', '00:00'],
    ])
    expect(button('Add a time')).toBeNull()
    expect(changes).toBe(0)
  })

  it('show the times of both ends when either has one', () => {
    draw({ start: '2026-12-02T18:30Z', end: '2026-12-09T12:30Z' }, IST)
    expect([shows('Start'), shows('End')]).toEqual([
      ['Dec 3', '00:00'],
      ['Dec 9', '18:00'],
    ])
  })
})

describe('typing a time', () => {
  it('keeps the boxes while a midnight is typed', () => {
    draw({ start: '2026-12-03T09:00Z' })
    type('Start', '00:00')
    expect(left().start).toBe('2026-12-03T00:00Z')
    expect(shows('Start')).toEqual(['Dec 3', '00:00'])
  })

  // A browser gives no value for a time that is only partly there.
  it('leaves a cleared box alone until it is left, and then shows the last time', () => {
    draw({ start: '2026-12-03T09:00Z' })
    // React reports what a handler throws there, and goes on.
    const thrown = vi.fn()
    window.addEventListener('error', thrown)
    type('Start', '')
    window.removeEventListener('error', thrown)
    expect(thrown).not.toHaveBeenCalled()
    expect(shows('Start')).toEqual(['Dec 3', ''])
    expect(changes).toBe(0)

    fireEvent.blur(clock('Start') as HTMLElement)
    expect(shows('Start')).toEqual(['Dec 3', '09:00'])

    type('Start', '')
    type('Start', '10:30')
    expect(left().start).toBe('2026-12-03T10:30Z')
  })

  // As it changes, Firefox draws the box anew from the value, which clears the parts that are still there.
  it("leaves the box's value attribute alone", () => {
    draw({ start: '2026-12-03T09:00Z' })
    const attribute = () => clock('Start')?.getAttribute('value')
    const before = attribute()
    type('Start', '')
    expect(attribute()).toBe(before)
  })

  // On March 8 the clocks of New York go from 02:00 to 03:00.
  it('shows what a time the clocks skip is taken as', () => {
    draw({ start: '2026-03-08T07:30Z' }, 'America/New_York')
    type('Start', '02:30')
    fireEvent.blur(clock('Start') as HTMLElement)
    expect(shows('Start')).toEqual(['Mar 8', '03:30'])
  })
})

describe('an end', () => {
  it('can be added, for the day or the hour the note starts in', () => {
    draw({ start: '2026-12-02T18:30Z' }, IST)
    expect(screen.queryByRole('button', { name: /^End date/ })).toBeNull()
    press('Add an end')
    expect(left().end).toBe('2026-12-03T18:30Z')
    expect(shows('End')).toEqual(['Dec 3'])
  })

  it('is an hour on for a note that has a time', () => {
    draw({ start: '2026-12-03T03:30Z' }, IST)
    press('Add an end')
    expect(left().end).toBe('2026-12-03T04:30Z')
    expect(shows('End')).toEqual(['Dec 3', '10:00'])
  })

  it.each([
    ['1 hour', '2026-12-03T04:30Z', ['Dec 3', '10:00']],
    ['1 day', '2026-12-04T03:30Z', ['Dec 4', '09:00']],
    ['1 week', '2026-12-10T03:30Z', ['Dec 10', '09:00']],
    ['until now', '2026-12-16T09:00Z', ['Dec 16', '14:30']],
  ])('is set by %s', (preset, end, row) => {
    draw({ start: '2026-12-03T03:30Z', ongoing: true }, IST)
    press(preset)
    expect(left()).toEqual({ start: '2026-12-03T03:30Z', end, ongoing: false })
    expect(shows('End')).toEqual(row)
  })

  it('can be left open', () => {
    draw({ start: '2026-12-03T03:30Z', end: '2026-12-03T04:30Z' }, IST)
    press('still going')
    expect(left()).toEqual({ start: '2026-12-03T03:30Z', end: undefined, ongoing: true })
    expect(screen.getByText('Still going')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^End date/ })).toBeNull()
  })

  it.each([
    ['a range', { start: '2026-12-03T03:30Z', end: '2026-12-03T04:30Z' }],
    ['an ongoing note', { start: '2026-12-03T03:30Z', ongoing: true }],
  ])('can be taken off %s', (_name, from) => {
    draw(from, IST)
    press('Remove end')
    expect(left()).toEqual({ start: '2026-12-03T03:30Z', end: undefined, ongoing: false })
    expect(button('Add an end')).not.toBeNull()
    expect(button('1 day')).toBeNull()
  })
})

describe('how long it is', () => {
  it.each<[string, Ends, string]>([
    ['whole days', { start: '2026-12-02T18:30Z', end: '2026-12-09T18:30Z' }, '7 days'],
    ['days and hours', { start: '2026-12-03T03:30Z', end: '2026-12-04T06:30Z' }, '1 day 3 hours'],
    ['a note still going', { start: '2026-12-14T03:30Z', ongoing: true }, '2 days 5 hours so far'],
    ['one that has yet to start', { start: '2026-12-20T03:30Z', ongoing: true }, ''],
  ])('is told of %s', (_name, from, length) => {
    draw(from, IST)
    expect(lengthShown()).toBe(length)
  })

  // Who can't see the date that a button above changes to is told of it.
  it.each<[string, string, RegExp]>([
    ['an end', '1 week', /^Dec 3, 09:00 to Dec 10, 09:00 (IST|GMT\+5:30), 7\sdays$/],
    ['a note still going', 'still going', /^Dec 3, 09:00 (IST|GMT\+5:30) to now, 13\sdays\s5\shours$/],
  ])('is told with both ends to a screen reader: %s', (_name, preset, told) => {
    draw({ start: '2026-12-03T03:30Z', end: '2026-12-03T04:30Z' }, IST)
    press(preset)
    expect(toldOfLength()).toMatch(told)
  })

  // It starts at 01:00.
  it('counts a day without a midnight as a day', () => {
    draw({ start: '2026-03-08T05:00Z', end: '2026-03-09T04:00Z' }, HAVANA)
    expect(lengthShown()).toBe('1 day')
  })

  it('is told of no note without an end', () => {
    draw({ start: '2026-12-03T03:30Z' }, IST)
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('an end the server would refuse', () => {
  const HOUR: Ends = { start: '2026-12-03T09:00Z', end: '2026-12-03T10:00Z' }

  it.each<[string, Ends, () => unknown, string]>([
    ['a start picked past it', HOUR, () => pick('Start', /December 4th/), 'The end must be after the start.'],
    [
      'a preset in the first minute',
      { start: '2026-12-16T09:00Z', ongoing: true },
      () => press('until now'),
      'A range lasts at least a minute.',
    ],
    // Its last day is then the one before it starts.
    [
      'whole days that start after the last',
      { start: '2026-12-03T00:00Z', end: '2026-12-10T00:00Z' },
      () => pick('Start', /December 10th/),
      'The end must be after the start.',
    ],
  ])('is told at once after %s', async (_name, from, change, reason) => {
    draw(from)
    expect(alert()).toBeUndefined()
    await change()
    expect(alert()).toBe(reason)
    // It has the place of the length.
    expect(screen.queryByRole('status')).toBeNull()
  })

  // A day is picked whole, unlike a time that is being typed.
  it('is told of a picked day while its calendar still closes', async () => {
    draw(HOUR)
    const calendar = await openCalendar('Start')
    await isOn(/December 3rd/)
    const fourth = calendar.getByRole('button', { name: /December 4th/ })
    // As a press on it does, before the click.
    act(() => fourth.focus())
    fireEvent.click(fourth)
    expect(alert()).toBe('The end must be after the start.')
  })

  // Typing 11:30 over 10:00 goes through 01:00.
  it('is told of a typed time only once its box is left', () => {
    draw(HOUR)
    type('End', '01:00')
    expect(alert()).toBeUndefined()
    type('End', '08:00')
    expect(alert()).toBeUndefined()
    expect(clock('End')?.getAttribute('aria-invalid')).not.toBe('true')
    expect(screen.getByRole('status').textContent).toBe('')

    fireEvent.blur(clock('End') as HTMLElement)

    const reason = screen.getByRole('alert')
    expect(reason.textContent).toBe('The end must be after the start.')
    for (const control of [day('End'), clock('End')]) {
      expect(control?.getAttribute('aria-invalid')).toBe('true')
      expect(control?.getAttribute('aria-describedby')).toBe(reason.id)
    }
  })

  it('is told of no longer as soon as it is right', () => {
    draw(HOUR)
    type('End', '08:00')
    fireEvent.blur(clock('End') as HTMLElement)
    type('End', '11:00')
    expect(alert()).toBeUndefined()
    expect(day('End').getAttribute('aria-invalid')).not.toBe('true')
  })

  it('is told of until then', () => {
    draw(HOUR)
    type('End', '08:00')
    fireEvent.blur(clock('End') as HTMLElement)
    type('End', '08:30')
    expect(alert()).toBe('The end must be after the start.')
  })

  it('is told as it is typed once a save was tried', () => {
    const { check } = draw(HOUR)
    type('End', '08:00')
    check()
    expect(alert()).toBe('The end must be after the start.')
  })

  it('is told after 400 days', () => {
    draw({ start: '2025-11-08T09:00Z', end: '2026-12-13T09:00Z' })
    fireEvent.blur(clock('End') as HTMLElement)
    expect(alert()).toBeUndefined()

    type('End', '09:01')
    fireEvent.blur(clock('End') as HTMLElement)
    expect(alert()).toBe('A range can last at most 400 days.')
  })
})

// What is pressed goes with what it does.
describe("the keyboard's focus", () => {
  it('goes on to what a press was for', () => {
    draw({ start: '2026-12-03T00:00Z' })
    press('Add an end')
    expect(document.activeElement).toBe(day('End'))
    press('Remove end')
    expect(document.activeElement).toBe(button('Add an end'))
    press('Add a time')
    expect(document.activeElement).toBe(clock('Start'))
  })

  it('stays on a preset', () => {
    draw({ start: '2026-12-03T00:00Z', ongoing: true })
    button('1 day')?.focus()
    press('1 day')
    expect(document.activeElement).toBe(button('1 day'))
    press('until now')
    expect(clock('Start')).not.toBeNull()
    expect(document.activeElement).toBe(button('1 day'))
  })
})

it('names each row with its own word, and holds the room of the other', () => {
  draw({ start: '2026-12-03T03:30Z', end: '2026-12-04T03:30Z' })
  const seen = (word: string) => screen.getAllByText(word).map(each => !each.classList.contains('invisible'))
  expect([seen('Start'), seen('End')]).toEqual([
    [true, false],
    [false, true],
  ])
})

it('has its calendar in the language chosen', async () => {
  await openIn('ru')
  const { NoteTimeFields: Rows } = await import('./note-time-fields')
  const start = new Date('2026-12-03T00:00Z')
  render(<Rows start={start} ongoing={false} timeZone="UTC" checked={false} onChange={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: /^Дата начала: / }))
  expect(within(await screen.findByRole('dialog')).getByText('Декабрь 2026 г.')).toBeTruthy()
})
