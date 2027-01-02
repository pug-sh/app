import { expect, it } from 'vitest'
import { replayClock } from './duration'

it('counts a replay clock from the session start', () => {
  expect([0, 12_000, 70_000, 3_723_000].map(replayClock)).toEqual(['0:00', '0:12', '1:10', '1:02:03'])
})

it('counts back to what came before the start', () => {
  expect([-400, -12_000, -70_500, -3_723_000].map(replayClock)).toEqual(['0:00', '-0:12', '-1:10', '-1:02:03'])
})
