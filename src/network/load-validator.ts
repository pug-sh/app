import type { Validator } from '@bufbuild/protovalidate'
import { reportError } from '@/analytics/sentry'

const WAIT_MS = 3_000

let loaded: Validator | undefined
let waited: Promise<void> | undefined

// Undefined when it can't be had: a tab older than the last deploy asks for a file that is gone, and a stalled download
// would hold a save past its deadline, so a tab waits once. The server checks every request against the same rules.
export const loadValidator = async () => {
  waited ??= Promise.race([
    import('./validator').then(({ validator }) => {
      loaded = validator
    }, reportError),
    new Promise<void>(resolve => setTimeout(resolve, WAIT_MS)),
  ])
  await waited
  return loaded
}
