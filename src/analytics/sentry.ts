import { Code, ConnectError } from '@connectrpc/connect'
import { captureException, type ErrorEvent, init, reactErrorHandler } from '@sentry/react'
import { sanitizeUrl } from './sanitize-url'

const dsn = import.meta.env.VITE_SENTRY_DSN

// oxlint-disable-next-line lingui/no-unlocalized-strings -- the names of Sentry's own parts
const DROPPED_INTEGRATIONS = new Set(['Breadcrumbs', 'BrowserSession'])

// The codes of a request that broke. Any other is an answer the server meant to give (not found, not allowed,
// invalid, unimplemented) or a call that was cancelled.
const FAULTS = new Set([Code.Unknown, Code.Internal, Code.Unavailable, Code.DeadlineExceeded, Code.DataLoss])

// The transport reports requests; this is for a generic failure that can come from anything else. Sentry marks
// what it captured, so reporting the transport's error again sends nothing.
export const reportError = (error: unknown, tags?: Record<string, string>, fingerprint?: string[]) => {
  if (!navigator.onLine) return
  if (error instanceof ConnectError && !FAULTS.has(error.code)) return
  captureException(error, { tags, fingerprint })
}

// Frames also hold '<anonymous>' and 'native', which sanitizeUrl would resolve against the origin.
const scrubFrameUrl = (url: string | undefined) => (url && /^https?:\/\//.test(url) ? sanitizeUrl(url) : url)

export const scrubEvent = (event: ErrorEvent) => {
  if (event.request) {
    if (event.request.url) event.request.url = sanitizeUrl(event.request.url)
    if (event.request.headers?.Referer) event.request.headers.Referer = sanitizeUrl(event.request.headers.Referer)
    delete event.request.query_string
    delete event.request.cookies
  }
  const onReplay = event.request?.url?.includes('/replays/')
  // An error with no stack gets a frame filed under location.href.
  for (const value of event.exception?.values ?? []) {
    // It can quote what was recorded.
    if (onReplay) delete value.value
    for (const frame of value.stacktrace?.frames ?? []) {
      frame.filename = scrubFrameUrl(frame.filename)
      frame.abs_path = scrubFrameUrl(frame.abs_path)
    }
  }
  // Console breadcrumbs survive dropping the integration.
  delete event.breadcrumbs
  return event
}

export const initSentry = () => {
  if (!dsn) return {}

  init({
    dsn,
    environment: import.meta.env.MODE,
    dataCollection: { userInfo: false, cookies: false, urlQueryParams: false },
    // Click breadcrumbs carry aria-label/title text and full URLs; sessions are not errors.
    integrations: defaults => defaults.filter(integration => !DROPPED_INTEGRATIONS.has(integration.name)),
    beforeSend: scrubEvent,
  })

  // Replacing React's root handlers also replaces their console logging, so put it back.
  const report = reactErrorHandler()
  const reportAndLog: typeof report = (error, info) => {
    report(error, info)
    console.error(error)
  }
  return { onCaughtError: report, onUncaughtError: reportAndLog, onRecoverableError: reportAndLog }
}
