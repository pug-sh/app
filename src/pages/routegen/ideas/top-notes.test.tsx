import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type Idea, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { at, EXPORTED, INVITED, idea, reaching, test, UNTESTED } from '@/test/ideas'
import { translatePage } from '@/test/page-translator'
import { speak } from '@/test/speak'
import { TopNotes } from './top-notes'

const NOW = new Date('2026-09-21T12:00:00Z')

beforeEach(() => void vi.setSystemTime(NOW))
afterEach(() => void vi.useRealTimers())

const read = (ideas: Idea[], nightly = true) => {
  const { container } = render(<TopNotes ideas={ideas} nightly={nightly} now={NOW} />)
  return [...container.querySelectorAll('p')].map(({ textContent }) => textContent?.replace(/\s+/g, ' ').trim())
}
const waiting = (init: Parameters<typeof test>[1], id = 'w') =>
  idea({ id, test: test(Verdict.NEEDS_MORE_PEOPLE, { arrivalCount: 0n, reachedCount: 0n, ...init }) })

it('has nothing to say where ideas get answers', () => {
  expect(read([INVITED, EXPORTED])).toEqual([])
  expect(read([UNTESTED])).toEqual([])
  expect(read([])).toEqual([])
})

it('says once when pug is new, from when on people count', () => {
  const init = { countingStartTime: at('2026-09-12') }
  expect(read([waiting(init, 'a'), waiting(init, 'b')])).toEqual([
    'Pug is new here, so at first everybody looks like a new person. Whether people come back can be tested from Sep 27 on, with those who come after Sep 12. What they do on the same day can be tested already.',
  ])
})

it('says once that nobody can be recognized', () => {
  expect(read([waiting({ cookielessCount: 900n }), UNTESTED])).toEqual([
    "Pug can't tell who comes back here, because visitors haven't accepted cookies. How consent works What they do on the same day can still be tested.",
  ])
  expect(screen.getByRole('link', { name: 'How consent works' }).getAttribute('href')).toMatch(/^https:\/\/docs\./)
})

// The first visitors have accepted cookies since the older one.
it('goes by the latest test', () => {
  const before = waiting({ cookielessCount: 900n, testTime: at('2026-09-19') }, 'before')
  const since = waiting({ arrivalCount: 84n, reachedCount: 6n, countingStartTime: at('2025-02-01') }, 'since')
  expect(read([before, since])[0]).toMatch(/^Pug can't say yet what brings people back here. Of the 84 new people /)
})

// The note sends people to such an idea, which is tested as soon as it is written.
it('stays after a later test about the same day', () => {
  const fresh = waiting({ countingStartTime: at('2026-09-12'), testTime: at('2026-09-19') })
  const visits = idea({ outcome: reaching({ kind: 'signed_up' }), test: test(Verdict.NO_DIFFERENCE) })
  expect(read([fresh, visits])[0]).toMatch(/^Pug is new here/)
})

it('says how few have come back so far', () => {
  const few = { arrivalCount: 84n, reachedCount: 6n, firstArrivalTime: at('2026-06-22') }
  const start =
    "Pug can't say yet what brings people back here. Of the 84 new people since Jun 22, 6 came back in their second week."
  expect(read([waiting(few)])).toEqual([
    `${start} Pug tests your ideas again every night, and answers once there are enough.`,
  ])
  // One about an event of last week saw fewer of the same people.
  expect(read([waiting(few), waiting({ testTime: at('2026-09-21') }, 'new')], false)).toEqual([
    start,
    expect.stringContaining("Pug hasn't tested ideas at night lately"),
  ])
})

// A short month ends in a full stop there.
it.each([
  ['ru', '12 сент.', '22 июн.'],
  ['pt', '12 de set.', '22 de jun.'],
] as const)('ends no sentence with a date in %s', (language, start, firstDay) => {
  speak(language)
  const fresh = waiting({ countingStartTime: at('2026-09-12') })
  const few = waiting({ arrivalCount: 84n, reachedCount: 6n, firstArrivalTime: at('2026-06-22') })
  const [[aboutFresh], [aboutFew]] = [read([fresh]), read([few])]
  expect(aboutFresh).toContain(start)
  expect(aboutFew).toContain(firstDay)
  expect(`${aboutFresh} ${aboutFew}`).not.toContain('..')
})

// A full stop there brings its own space, and a link has none.
it('leaves a space in Chinese after a link alone', () => {
  speak('zh')
  const few = { arrivalCount: 84n, reachedCount: 6n, countingStartTime: at('2025-02-01') }
  const nobody = read([waiting({ cookielessCount: 900n })])[0]
  const some = read([waiting({ ...few, cookielessCount: 900n })])[0]
  const early = read([waiting(few)])[0]
  expect(nobody).toMatch(/。了解同意机制 同一天/)
  expect(some).toMatch(/。了解同意机制 \S+以来新来的84人中/)
  expect([nobody, some, early].join('\n')).not.toContain('。 ')
})

it('goes by the next test on a page that a browser has translated', () => {
  const few = (arrivalCount: bigint) => [waiting({ arrivalCount, reachedCount: 6n })]
  const { container, rerender } = render(<TopNotes ideas={few(84n)} nightly now={NOW} />)
  translatePage(container)
  rerender(<TopNotes ideas={few(90n)} nightly now={NOW} />)
  expect(container.textContent).toContain('Of the 90 new people since Jun 22, 6 came back in their second week.')
})

it('says so when nobody at all has been here long enough', () => {
  expect(read([waiting({})])[0]).toMatch(
    /^Pug can't say yet what brings people back here. No new person has their second week behind them yet. Pug tests/,
  )
})

it('says whom it leaves out where many come without cookies', () => {
  const init = { arrivalCount: 84n, reachedCount: 6n, cookielessCount: 900n, countingStartTime: at('2025-02-01') }
  expect(read([waiting(init)])[0]).toMatch(
    /^Pug can't tell whether visitors who haven't accepted cookies come back, so only the others count here. How consent works Of the 84 new people since Jun 22, 6 came back/,
  )
})

it('keeps to coming back, since a section says itself how few visits there were', () => {
  const visits = idea({
    outcome: reaching({ kind: 'signed_up' }),
    test: test(Verdict.NEEDS_MORE_PEOPLE, { arrivalCount: 20n, reachedCount: 1n, cookielessCount: 20n }),
  })
  expect(read([visits])).toEqual([])
})

// A server that was updated this morning hasn't had a night yet.
it('says that Pug tested nothing at night only once a night has been missed', () => {
  const written = (day: string) => idea({ ...INVITED, createTime: at(day) })
  expect(read([written('2026-09-20')], false)).toEqual([])
  expect(read([written('2026-09-20'), written('2026-09-18')], false)).toEqual([
    "Pug hasn't tested ideas at night lately, so their numbers stay as they are until somebody opens one and tests it again.",
  ])
})
