import { vi } from 'vitest'

// Starts what listens to the page for as long as the tab lives. Returns what takes its listeners off again.
export const startListening = (start: () => void) => {
  const added = ([document, window] as EventTarget[]).map(target => ({
    target,
    listen: vi.spyOn(target, 'addEventListener'),
  }))
  start()
  const removals = added.flatMap(({ target, listen }) => {
    const calls = [...listen.mock.calls]
    listen.mockRestore()
    return calls.map(call => () => target.removeEventListener(...call))
  })
  return () => {
    for (const remove of removals) remove()
  }
}
