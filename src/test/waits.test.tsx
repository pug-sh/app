import { render, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { expect, it, vi } from 'vitest'

// As on a busy machine: when the event loop goes on, every timer without a delay is due.
const beBusy = () => {
  const end = performance.now() + 3
  while (performance.now() < end);
}

it('ends a wait only once the effects of what it waited for have run', async () => {
  const startListening = vi.fn()
  const Late = () => {
    useEffect(() => startListening(), [])
    return 'Here'
  }
  const Page = () => {
    const [shown, setShown] = useState(false)
    useEffect(() => {
      const timer = setTimeout(setShown, 0, true)
      return () => clearTimeout(timer)
    }, [])
    return shown && <Late />
  }
  render(<Page />)
  await waitFor(() => {
    expect(document.body.textContent).toBe('Here')
    // Comes once the wait has set the timer that ends it.
    process.nextTick(beBusy)
  })
  expect(startListening).toHaveBeenCalled()
})
