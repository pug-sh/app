import { Code, ConnectError } from '@connectrpc/connect'
import type { ErrorEvent } from '@sentry/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sentry = vi.hoisted(() => ({ init: vi.fn(), report: vi.fn(), capture: vi.fn() }))
vi.mock('@sentry/react', () => ({
  init: sentry.init,
  reactErrorHandler: () => sentry.report,
  captureException: sentry.capture,
}))

const load = async (dsn: string) => {
  vi.stubEnv('VITE_SENTRY_DSN', dsn)
  vi.resetModules()
  return import('./sentry')
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('scrubEvent', () => {
  it('masks URLs and drops query, cookies and breadcrumbs', async () => {
    const { scrubEvent } = await load('')
    const event = scrubEvent({
      type: undefined,
      request: {
        url: 'https://app.pug.sh/p/1/profiles/jane@example.com?ef=secret',
        query_string: 'ef=secret',
        cookies: { a: 'b' },
        headers: { Referer: 'https://app.pug.sh/magic-link?token=abc' },
      },
      breadcrumbs: [{ message: 'jane@example.com' }],
    } as ErrorEvent)

    expect(event.request?.url).toBe('https://app.pug.sh/p/1/profiles/:profileId')
    expect(event.request?.headers?.Referer).toBe('https://app.pug.sh/magic-link')
    expect(event.request?.query_string).toBeUndefined()
    expect(event.request?.cookies).toBeUndefined()
    expect(event.breadcrumbs).toBeUndefined()
  })

  it('masks a stack frame filed under the page URL and leaves non-URL frames alone', async () => {
    const { scrubEvent } = await load('')
    const event = scrubEvent({
      type: undefined,
      exception: {
        values: [
          {
            stacktrace: {
              frames: [
                {
                  filename: 'https://app.pug.sh/p/1/profiles/jane@example.com?ef=x',
                  abs_path: 'https://app.pug.sh/shared/tok',
                },
                { filename: 'https://app.pug.sh/assets/index-abc.js' },
                { filename: '<anonymous>' },
              ],
            },
          },
        ],
      },
    } as ErrorEvent)

    const frames = event.exception?.values?.[0].stacktrace?.frames
    expect(frames?.[0]).toEqual({
      filename: 'https://app.pug.sh/p/1/profiles/:profileId',
      abs_path: 'https://app.pug.sh/shared/:shareId',
    })
    expect(frames?.[1].filename).toBe('https://app.pug.sh/assets/index-abc.js')
    expect(frames?.[2].filename).toBe('<anonymous>')
  })

  it('drops the words of an error on a replay, which can quote what was recorded', async () => {
    const { scrubEvent } = await load('')
    const sentFrom = (url: string) => {
      const exception = { values: [{ type: 'InvalidCharacterError', value: "'jane@example.com' is not a valid name" }] }
      return scrubEvent({ type: undefined, request: { url }, exception } as ErrorEvent).exception?.values?.[0]
    }

    expect(sentFrom('https://app.pug.sh/p/1/replays/2')).toEqual({ type: 'InvalidCharacterError' })
    expect(sentFrom('https://app.pug.sh/p/1/insights')?.value).toContain('is not a valid name')
  })

  it('passes an event without a request', async () => {
    const { scrubEvent } = await load('')

    expect(scrubEvent({ type: undefined, message: 'x' } as ErrorEvent)).toEqual({ type: undefined, message: 'x' })
  })
})

describe('initSentry', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('does nothing without a DSN', async () => {
    const { initSentry } = await load('')

    expect(initSentry()).toEqual({})
    expect(sentry.init).not.toHaveBeenCalled()
  })

  it('scrubs every event, keeps user data off and drops breadcrumbs and sessions', async () => {
    const { initSentry, scrubEvent } = await load('https://k@o.ingest.sentry.io/1')
    initSentry()

    const options = sentry.init.mock.calls[0][0]
    expect(options.beforeSend).toBe(scrubEvent)
    expect(options.dataCollection).toEqual({ userInfo: false, cookies: false, urlQueryParams: false })
    const names = options.integrations([{ name: 'Breadcrumbs' }, { name: 'BrowserSession' }, { name: 'Dedupe' }])
    expect(names).toEqual([{ name: 'Dedupe' }])
  })

  it('still logs uncaught and recoverable root errors', async () => {
    const { initSentry } = await load('https://k@o.ingest.sentry.io/1')
    const options = initSentry()
    const error = new Error('boom')

    options.onUncaughtError?.(error, { componentStack: '' })
    options.onRecoverableError?.(error, { componentStack: '' })

    expect(sentry.report).toHaveBeenCalledTimes(2)
    expect(console.error).toHaveBeenCalledTimes(2)
  })
})

describe('reportError', () => {
  it('reports a request that broke, and an error that is not a request', async () => {
    const { reportError } = await load('')
    const fault = new ConnectError('internal error', Code.Internal)
    const crash = new TypeError("Cannot read properties of undefined (reading 'id')")

    reportError(fault, { rpc: 'shared.insights.v1.InsightsService/Query' })
    reportError(crash)

    expect(sentry.capture.mock.calls).toEqual([
      [fault, { tags: { rpc: 'shared.insights.v1.InsightsService/Query' } }],
      [crash, { tags: undefined }],
    ])
  })

  it('leaves out what the server meant to answer, and a call that was cancelled', async () => {
    const { reportError } = await load('')

    for (const code of [
      Code.NotFound,
      Code.PermissionDenied,
      Code.InvalidArgument,
      Code.Unauthenticated,
      Code.Unimplemented,
      Code.Canceled,
    ]) {
      reportError(new ConnectError('refused', code))
    }

    expect(sentry.capture).not.toHaveBeenCalled()
  })

  it('says nothing while the browser is offline', async () => {
    const { reportError } = await load('')
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    reportError(new ConnectError('Failed to fetch', Code.Unknown))

    expect(sentry.capture).not.toHaveBeenCalled()
  })
})
