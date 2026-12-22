import { reportError } from '@/analytics/sentry'

const WAIT_MS = 3_000

// Undefined when it can't be had: a tab older than the last deploy asks for a file that is gone, and a stalled download
// would hold a save, or a session's refresh, past its deadline. The server checks every request against the same rules.
export const loadValidator = () => {
  const late = new Promise<undefined>(resolve => setTimeout(resolve, WAIT_MS))
  return Promise.race([import('./validator').then(({ validator }) => validator), late]).catch((error: unknown) => {
    reportError(error)
    return undefined
  })
}
