import { act, fireEvent } from '@testing-library/react'

/**
 * Clicks what a search brings, and lets what follows from the click come in. The search ends before `act` opens: while it
 * is open, React holds back each redraw that an answer brings, so what isn't there at the first look would never come.
 */
export const clickFound = async (found: Promise<HTMLElement>) => {
  const element = await found
  await act(async () => void fireEvent.click(element))
}
