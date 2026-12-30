import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { translatePage } from '@/test/page-translator'
import type { MissingId } from '../once-per'
import { OncePerLine } from './once-per-line'

const STEPS = ['level_started', 'boss_reached', 'level_completed']
const line = (missing: MissingId) => (
  <OncePerLine property="attempt_id" missing={missing} nameOf={step => STEPS[step]} short={false} saysHow />
)

it.each<[string, MissingId, string]>([
  [
    'how many events lack it',
    { case: 'some', step: 2, percent: 20 },
    "20% of level_completed events don't have it and are left out.",
  ],
  [
    'which step never has it',
    { case: 'later', step: 1 },
    'No boss_reached event has it in this period, so step 2 stays at 0.',
  ],
])('says %s after the next answer, on a page that a browser has translated', (_, missing, says) => {
  const { container, rerender } = render(line({ case: 'some', step: 2, percent: 40 }))
  translatePage(container)
  rerender(line(missing))
  // The link stays at the end.
  expect(container.textContent).toBe(`Each person counts once per attempt_id. ${says} How to send it`)
})
