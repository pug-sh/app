import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isFiltered, type ReplayFilters, readFilters, writeFilters } from './filters'

const NONE: ReplayFilters = {
  time: undefined,
  rage: false,
  dead: false,
  duration: undefined,
  page: undefined,
  user: undefined,
}

beforeEach(() => window.history.replaceState(null, '', '/p/p1/replays'))

describe('the filters in the address', () => {
  it('come back as they went in', () => {
    const filters = {
      time: { from: new Date(1000), to: new Date(2000) },
      rage: true,
      dead: true,
      duration: 120,
      page: '/search?q=a+b&c',
      user: 'ana+1@example.com',
    }
    writeFilters(filters)
    expect(readFilters()).toEqual(filters)
    writeFilters(NONE)
    expect(window.location.search).toBe('')
  })

  // Its dates move on, so a link opened tomorrow shows tomorrow's last 7 days.
  it('hold a preset by its name', () => {
    vi.useFakeTimers({ now: new Date(2026, 8, 1, 12) })
    const { time } = readFilters('?last=Last+7+days')
    expect(time?.label).toBe('Last 7 days')
    writeFilters({ time })
    expect(window.location.search).toBe('?last=Last+7+days')
    vi.setSystemTime(new Date(2026, 8, 2, 12))
    expect(readFilters().time!.from.getTime()).toBeGreaterThan(time!.from.getTime())
    vi.useRealTimers()
  })

  it.each(['?last=Whenever', '?tf=1000', '?tf=2000&tt=1000', '?tf=a&tt=b', '?min=-5', '?min=1.5', '?min=x', '?page=+'])(
    'are none where they make no sense: %s',
    search => expect(readFilters(search)).toEqual(NONE),
  )
})

it('isFiltered is about any of them', () => {
  expect(isFiltered(NONE)).toBe(false)
  for (const one of [
    { rage: true },
    { duration: 30 },
    { page: '/a' },
    { time: { from: new Date(0), to: new Date(1) } },
  ]) {
    expect(isFiltered({ ...NONE, ...one })).toBe(true)
  }
})
