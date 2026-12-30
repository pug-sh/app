import { describe, expect, it } from 'vitest'
import { maskEvent } from './sanitize-url'

const event = (autoProperties: Record<string, string>, customProperties = {}, kind = 'page_view') => ({
  kind,
  autoProperties,
  customProperties,
})

describe('maskEvent', () => {
  it('masks path IDs and drops the query on both URL auto-properties', () => {
    const masked = maskEvent(
      event({
        $url: 'https://app.pug.sh/profiles/jane@example.com/sessions/01J2?ef=%5B%7B%22value%22%3A%22jane%22%7D%5D',
        $referrer: 'https://app.pug.sh/shared/tok_live_abc#x',
      }),
    )

    expect(masked.autoProperties.$url).toBe('https://app.pug.sh/profiles/:profileId/sessions/:sessionId')
    expect(masked.autoProperties.$referrer).toBe('https://app.pug.sh/shared/:shareId')
  })

  it('masks path IDs under a /p/:projectId prefix', () => {
    const masked = maskEvent(
      event({
        $url: 'https://app.pug.sh/p/42/profiles/jane@example.com/sessions/01J2',
        $referrer: 'https://app.pug.sh/p/42/dashboards/d1',
      }),
    )

    expect(masked.autoProperties.$url).toBe('https://app.pug.sh/p/42/profiles/:profileId/sessions/:sessionId')
    expect(masked.autoProperties.$referrer).toBe('https://app.pug.sh/p/42/dashboards/:dashboardId')
  })

  it("masks a replay's session", () => {
    const masked = maskEvent(event({ $url: 'https://app.pug.sh/p/42/replays/01J2', $referrer: '' }))

    expect(masked.autoProperties.$url).toBe('https://app.pug.sh/p/42/replays/:sessionId')
  })

  it('keeps /dashboards/new under a /p/:projectId prefix', () => {
    const masked = maskEvent(event({ $url: 'https://app.pug.sh/p/42/dashboards/new', $referrer: '' }))

    expect(masked.autoProperties.$url).toBe('https://app.pug.sh/p/42/dashboards/new')
  })

  it('masks the SSO connection an OAuth callback returns to, and drops the code it carries', () => {
    const masked = maskEvent(
      event({ $url: 'https://app.pug.sh/oauth/callback/d3uqa6s1m7j9b2c4e5f0?code=live&state=s', $referrer: '' }),
    )

    expect(masked.autoProperties.$url).toBe('https://app.pug.sh/oauth/callback/:connectionId')
  })

  // A direct visit reports ''; resolving that against the origin would report the landing page as
  // its own referrer, i.e. invent a navigation that never happened.
  it('leaves a referrer-less page view empty', () => {
    expect(maskEvent(event({ $url: 'https://app.pug.sh/overview', $referrer: '' })).autoProperties.$referrer).toBe('')
  })

  it('masks a form action, which is a custom property rather than an auto one', () => {
    const masked = maskEvent(
      event({ $url: 'https://app.pug.sh/sign-in', $referrer: '' }, { action: '/magic-link?token=live' }, 'form_submit'),
    )

    expect(masked.customProperties).toEqual({ action: 'http://localhost:3000/magic-link' })
  })

  // The app's links carry the same IDs as its pages, so a clicked one is masked the same way.
  it('masks where a clicked link goes', () => {
    const masked = maskEvent(
      event(
        { $url: 'https://app.pug.sh/p/42/overview', $referrer: '' },
        { tag: 'A', href: 'https://app.pug.sh/p/42/profiles/jane%40example.com/sessions/01J2' },
        'click',
      ),
    )

    expect(masked.customProperties).toEqual({
      tag: 'A',
      href: 'https://app.pug.sh/p/42/profiles/:profileId/sessions/:sessionId',
    })
  })

  // The SDK has already taken the address out of a mailto link. It has no path to mask, and rebuilding
  // it from an origin would send "null".
  it('keeps the scheme of a clicked link that is not a web address', () => {
    const masked = maskEvent(
      event({ $url: 'https://app.pug.sh/', $referrer: '' }, { href: 'mailto:redacted' }, 'click'),
    )

    expect(masked.customProperties).toEqual({ href: 'mailto:redacted' })
  })

  // customProperties values are the caller's own types, so `action` is not necessarily a URL string.
  it('leaves a non-string action alone', () => {
    const masked = maskEvent(event({ $url: 'https://app.pug.sh/', $referrer: '' }, { action: 42 }, 'form_submit'))

    expect(masked.customProperties).toEqual({ action: 42 })
  })

  // `form.action` reflects raw attribute text when the browser can't parse it, so this is reachable
  // and a throw here costs the whole event, not just the one URL.
  it('blanks a URL too malformed to parse', () => {
    const masked = maskEvent(
      event({ $url: 'http://[', $referrer: 'https://%' }, { action: 'http://a b' }, 'form_submit'),
    )

    expect(masked.autoProperties.$url).toBe('')
    expect(masked.autoProperties.$referrer).toBe('')
    expect(masked.customProperties).toEqual({ action: '' })
  })

  // The tab title names the project and its org, and the SDK reads it off the page for every page view.
  it("pins a page view's title to Pug", () => {
    const masked = maskEvent(
      event({ $url: 'https://app.pug.sh/p/42/insights', $referrer: '', $pageTitle: 'First · Org A · Insights · Pug' }),
    )

    expect(masked.autoProperties.$pageTitle).toBe('Pug')
  })

  // Only page views carry a title, so adding one to a click would change what every click sends.
  it('gives no title to an event that came without one', () => {
    const masked = maskEvent(event({ $url: 'https://app.pug.sh/p/42/insights', $referrer: '' }, {}, 'click'))

    expect(masked.autoProperties).not.toHaveProperty('$pageTitle')
  })
})
