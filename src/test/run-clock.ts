import { act } from '@testing-library/react'
import { MotionGlobalConfig } from 'motion/react'
import { vi } from 'vitest'

// Motion took the browser's own frames as it loaded, and asks the held clock how far it is. So a line on its way to a new
// shape would never get there, and `act` would wait for it forever.
MotionGlobalConfig.skipAnimations = true

/**
 * Lets a fake clock run while a page works by it. React does what a step brings only after it, and what a page loads on
 * demand takes real time, so one step over a whole minute would skip most of what happens within it.
 */
export const runClock = async (seconds: number) => {
  const step = Math.max(1, Math.ceil(seconds / 100))
  for (let left = seconds; left > 0; left -= step) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(left, step) * 1000)
      await vi.dynamicImportSettled()
    })
  }
}
