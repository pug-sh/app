import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TimeRange } from '@/components/date-range-picker'
import { TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { noteLinkHref } from '@/lib/note-link'
import { noteWindow, periodKey, readPeriod, writePeriod } from './period'

const NO_END = new Date('2100-01-01T00:00:00Z')

const preset = (label: string): TimeRange => {
  const found = TIME_RANGE_PRESETS.find(each => each.label === label)
  if (!found) throw new Error(`no preset labelled '${label}'`)
  return { ...found.resolve(), label }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 24, 15, 30))
  window.history.replaceState(null, '', '/p/p1/notes')
})
afterEach(() => void vi.useRealTimers())

describe('the notes a period reads', () => {
  it('has no end where the period reaches today, so what is planned is in it', () => {
    expect(noteWindow(preset('Last 3 months'))).toEqual({ from: new Date(2026, 8, 25), to: NO_END })
    // The calendar ends a day picked in it at the last moment of that day.
    const throughToday = { from: new Date(2026, 11, 1), to: new Date(2026, 11, 24, 23, 59, 59, 999) }
    expect(noteWindow(throughToday)).toEqual({ from: new Date(2026, 11, 1), to: NO_END })
  })

  it.each(['Yesterday', 'Last week', 'Last month'])('ends %s where it ends', label => {
    const { from, to } = preset(label)
    expect(noteWindow({ from, to, label })).toEqual({ from, to })
  })

  it('ends one picked into next month where it ends', () => {
    const picked = { from: new Date(2026, 11, 1), to: new Date(2027, 0, 15, 23, 59, 59, 999) }
    expect(noteWindow(picked)).toEqual(picked)
  })

  it('starts all time where the server starts taking notes', () => {
    expect(noteWindow(undefined)).toEqual({ from: new Date('2000-01-01T00:00:00Z'), to: NO_END })
  })
})

// The browser keeps a period's name for the tab that picked it, so a link has only the times.
const openAsLink = () => window.history.pushState(null, '', window.location.href)

describe('the period in the address', () => {
  it('opens on the last 3 months, which never go in it', () => {
    expect(readPeriod()?.label).toBe('Last 3 months')
    writePeriod(preset('Yesterday'))
    expect(window.location.search).not.toBe('')
    writePeriod(preset('Last 3 months'))
    expect(window.location.search).toBe('')
  })

  it('opens on the last 3 months for one nobody can read', () => {
    expect(readPeriod('?tf=abc&tt=1')?.label).toBe('Last 3 months')
  })

  it('keeps all time', () => {
    writePeriod(undefined)
    expect(readPeriod()).toBeUndefined()
  })

  it('keeps one that has ended', () => {
    const { from, to } = preset('Yesterday')
    writePeriod({ from, to, label: 'Yesterday' })
    openAsLink()
    expect(readPeriod()).toEqual({ from, to })
  })

  // Its end as a time would make a link opened the next day miss what was written since.
  it('says since when of one that reached today, and reads what came later too', () => {
    writePeriod(preset('Last 6 months'))
    openAsLink()
    vi.setSystemTime(new Date(2026, 11, 27, 9))
    const reopened = readPeriod()
    expect(reopened).toMatchObject({ from: new Date(2026, 5, 25), label: 'Since Jun 25' })
    expect(noteWindow(reopened)).toEqual({ from: new Date(2026, 5, 25), to: NO_END })
  })

  it('keeps its name once the page is loaded again, and stays the same one while the clock moves on', () => {
    writePeriod(preset('Last 6 months'))
    const key = periodKey(window.location.search)
    vi.setSystemTime(new Date(2026, 11, 27, 9))
    expect(readPeriod()).toEqual(preset('Last 6 months'))
    expect(periodKey(window.location.search)).toBe(key)
  })

  it('stays the same one when a linked note goes from the address', () => {
    writePeriod(preset('Last 7 days'))
    const { search } = window.location
    expect(periodKey(`${search}&note=${'a'.repeat(20)}`)).toBe(periodKey(search))
    writePeriod(preset('Yesterday'))
    expect(periodKey(window.location.search)).not.toBe(periodKey(search))
  })

  // "Copy link" writes the window it was given into an address that has none.
  it("keeps a planned note in its link's period, also once its day has come", () => {
    const link = noteLinkHref('https://pug.example/p/p1/notes', 'a'.repeat(20), {
      ...noteWindow(readPeriod()),
      granularity: undefined,
    })
    vi.setSystemTime(new Date(2027, 1, 1))
    const { from, to } = noteWindow(readPeriod(new URL(link).search))
    const planned = new Date(2027, 0, 6)
    expect(from < planned && planned < to).toBe(true)
  })
})
