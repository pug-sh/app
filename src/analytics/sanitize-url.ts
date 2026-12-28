// Redaction for what the SDK reads off the page, wired through `beforeSend`: its `$url` / `$referrer` /
// form-action / clicked-link capture, and the page title.
//
// This dashboard is not a normal integration: almost everything it renders belongs to someone
// else. A profileId is a *customer's* end-user distinct ID, frequently their email, so an
// unredacted URL would pull third parties' PII into our own project and make us a controller of
// data we only process. A shareId is worse: it is the bearer credential for a public dashboard,
// and /magic-link's `token` is a live sign-in credential. None of it may leave the device.
//
// Runs synchronously on every event, so it stays allocation-light and side-effect-free. The SDK
// fails closed around it, but harder than the removed `sanitizeUrl` hook did: a throw now drops
// the whole event rather than blanking the one URL, so nothing here may throw on its input.

import type { BeforeSendEvent } from '@pug-sh/browser'

// Static children of /dashboards that are routes, not IDs. Without this, /dashboards/new (a real
// page whose usage we want to see) would be masked into the :dashboardId bucket and vanish.
const DASHBOARD_STATIC_SEGMENTS = new Set(['new'])

const maskPath = (pathname: string) => {
  const segments = pathname.split('/')

  // segments[0] is always '' for an absolute path, so the route root sits at [1], or at [3] under /p/:projectId.
  const r = segments[1] === 'p' ? 3 : 1
  switch (segments[r]) {
    case 'profiles':
      if (segments[r + 1]) segments[r + 1] = ':profileId'
      // /profiles/:profileId/sessions/:sessionId: the tab segment after the ID is static and kept.
      if (segments[r + 2] === 'sessions' && segments[r + 3]) segments[r + 3] = ':sessionId'
      break
    case 'replays':
      if (segments[r + 1]) segments[r + 1] = ':sessionId'
      break
    case 'dashboards':
      if (segments[r + 1] && !DASHBOARD_STATIC_SEGMENTS.has(segments[r + 1])) segments[r + 1] = ':dashboardId'
      break
    case 'shared':
      if (segments[r + 1]) segments[r + 1] = ':shareId'
      break
    case 'oauth':
      if (segments[r + 1] === 'callback' && segments[r + 2]) segments[r + 2] = ':connectionId'
      break
  }

  return segments.join('/')
}

// Drops every query param rather than denylisting the known-sensitive ones. The app encodes
// Insights state into the query as JSON (`ef`/`pf` carry property-filter *values*, i.e. customer
// PII; `bd`/`tk`/`it`/`gr`/`tf`/`tt` carry UI state) and /magic-link carries `token`. An allowlist
// would need updating every time a param is added, and the failure mode of forgetting is silent,
// permanent PII in our own analytics. Nothing in this app's query string is worth that risk:
// what we actually want from the query is answered by explicit track() calls instead.
//
// This does NOT cost UTM attribution. The SDK parses $utmSource/$utmMedium/etc. from
// window.location.search directly and never routes them through this function (see track.ts),
// so the acquisition funnel from pug.sh survives intact.
export const sanitizeUrl = (raw: string) => {
  // '' is a referrer-less page view; resolving it against the origin would fabricate a self-referral.
  if (!raw) return raw

  try {
    const url = new URL(raw, window.location.origin)
    url.search = ''
    url.hash = ''
    url.pathname = maskPath(url.pathname)
    return url.toString()
  } catch {
    // A URL we can't parse is one we can't mask, so it's dropped rather than passed through.
    return ''
  }
}

// Every URL the SDK sends, and the page title. The first two URLs are auto-properties present on
// every event; a form's action and a clicked link's address are custom properties, whose values are
// typed as the caller's own, hence the typeof narrowing. The SDK's own `redactUrlParams` pass has
// already run, but it only blanks known-sensitive param *values*; the structural masking above is
// ours alone.
export const maskEvent = (event: BeforeSendEvent) => {
  event.autoProperties.$url = sanitizeUrl(event.autoProperties.$url)
  event.autoProperties.$referrer = sanitizeUrl(event.autoProperties.$referrer)

  const { action, href } = event.customProperties
  if (event.kind === 'form_submit' && typeof action === 'string') {
    event.customProperties.action = sanitizeUrl(action)
  }
  if (event.kind === 'click' && typeof href === 'string') {
    event.customProperties.href = sanitizeUrl(href)
  }

  // The tab title names the project and its org (DocumentTitle), and the SDK sends it with every page
  // view, so it goes out as what index.html ships, the value every page view has carried. It would
  // name the wrong page anyway: the SDK reads it at pushState, before React sets the new page's title.
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- a product name
  if ('$pageTitle' in event.autoProperties) event.autoProperties.$pageTitle = 'Pug'

  return event
}
