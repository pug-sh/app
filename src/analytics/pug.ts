// Pug dogfooding itself: this dashboard reports its own usage through @pug-sh/browser, into an
// ordinary Pug project, over the same public-key ingest path a customer would use.
//
// Every export is a no-op unless VITE_PUG_PROJECT_ID and VITE_PUG_PUBLIC_KEY are both set, so an
// unconfigured checkout (the dev default) sends nothing. That gate is enforced here rather than
// leaned on from the SDK: the SDK's pre-init calls are already safe no-ops, but each one warns
// through an ungated console.warn, which would put "[Pug SDK] track() called before init()" behind
// every click in local dev.

import { getTrackingConsent, identify, init, reset, setTrackingConsent, type TrackFn, track } from '@pug-sh/browser'
import { onPageTranslated } from '@/lib/translated-text'
import { maskEvent } from './sanitize-url'

const projectId = import.meta.env.VITE_PUG_PROJECT_ID
const publicKey = import.meta.env.VITE_PUG_PUBLIC_KEY

// Exported so a caller can skip work that exists only to feed analytics: an unconfigured
// (self-hosted) dashboard should not spend a request on identity it will never report.
export const analyticsEnabled = Boolean(projectId && publicKey)

export const initAnalytics = () => {
  // Exactly one of the two set is a deploy typo, not an intentional "off": neither-set is silent by
  // design, but a half-configured build believes analytics is on while sending nothing, and stays
  // that way until someone notices an empty dashboard. Warn once (init runs once at startup) so the
  // misconfiguration surfaces instead of hiding behind the same silent no-op as the disabled default.
  if (Boolean(projectId) !== Boolean(publicKey)) {
    console.warn(
      '[analytics] Only one of VITE_PUG_PROJECT_ID / VITE_PUG_PUBLIC_KEY is set, so dogfooding stays OFF. Set both or neither.',
    )
  }

  if (!analyticsEnabled) return

  init(projectId, {
    apiKey: publicKey,
    // No crossSubdomainTracking: identity stays on app.pug.sh, because the privacy policy promises
    // pug.sh and docs.pug.sh never link a visit to an account. The SDK defaults to 'cookieless',
    // where identify() is a no-op and every signed-in session would stay anonymous.
    // persist is for setAnalyticsOptOut below: without it the SDK forgets a "no" with the page.
    trackingConsent: { initial: 'granted', persist: true },
    // Keeps our own Playwright runs and headless crawlers out of the funnel; the SDK default is off.
    excludeAutomatedBrowsers: true,
    beforeSend: maskEvent,
    // An allowlist, not a denylist: every key omitted here is off, so this is the SDK's default set
    // minus `scroll`. `{ scroll: false }` would not do it: it is a compile error, and under an
    // allowlist it would mean "capture nothing".
    autoCapture: { pageView: true, click: true, form: true, rageClick: true, deadClick: true },
  })

  // Clicks stay on deliberately. What keeps that safe is the `data-pug-no-capture` marker on <main>
  // in App.tsx, and on the shared popups (components/ui), which are drawn outside it: click and
  // dead-click capture send the clicked element's innerText, and a click on a link also sends its
  // address. In this app both are customer data.
  // The marker keeps both out under the content region while still counting the interaction, so app
  // chrome (sidebar, header) keeps meaningful labels and the data surfaces send structure only.
  // Buttons inside <main> are covered by explicit trackFeature() calls instead (see below).

  // Which languages people already read Pug in, to help pick the ones we offer next.
  onPageTranslated(language => trackEvent('page_translated', { language }))
}

// Gated passthrough. Typed as TrackFn so call sites keep the SDK's well-known-event autocomplete
// and property checking; unknown event names still fall through to loose props.
export const trackEvent: TrackFn = (kind: string, props?: Parameters<TrackFn>[1], opts?: Parameters<TrackFn>[2]) => {
  if (!analyticsEnabled) return
  track(kind, props, opts)
}

// The answer to "what buttons are users clicking".
//
// Click autocapture can't answer it here on its own: of a button it sends only tag/id/class/innerText,
// this app's carry no ids and Tailwind-soup classes, and an icon-only one (every hover-revealed row
// action) reports tag `svg` with empty text, as SVG elements have no innerText. On top of that the
// <main> marker blanks the label text of the very buttons we care about.
//
// So the buttons that matter get named explicitly. `feature_used` is the well-known event built
// for this, which makes the question a single featureId breakdown in Insights rather than an
// archaeology dig through class strings. featureId is the stable key ('dashboard.create'); rename
// featureName freely, but treat featureId as a wire contract: changing one splits its own history.
// Taken as a named object, not two positional strings, so the stable key and the free label can't be
// transposed at a call site (they are the same type, so nothing else would catch the swap).
//
// details tell uses of one feature apart, such as by the kind of note opened. Like every property, each is a category,
// a count or one of our own ids.
export const trackFeature = (
  { featureId, featureName }: { featureId: string; featureName: string },
  details?: Record<string, string | number>,
) => {
  trackEvent('feature_used', { ...details, featureId, featureName })
}

// Identity. externalId stays the JWT's customerId, and the email is a trait rather than the ID it
// looks like it could be: a profile is keyed by (project, externalId) with no rename path, so an
// address would strand the profile the day someone changes theirs, and post-identify it is the
// distinct ID stamped on every event and held in plaintext in app.pug.sh's localStorage. As a trait
// it still identifies the person, on the profile's secondary line, though not as the label:
// resolveIdentity prefers only a *name* trait over the external ID.
//
// CustomerTraits is a closed shape, not Record<string, string>, because this is the one call that
// attaches persistent identity: a PII boundary. Our own first-party account labels only, never a
// *customer's* end-user email/id and never free customer text: a stray trait on a direct call is
// then a compile error, and adding one is a deliberate edit here rather than a key at a caller.
export type CustomerTraits = {
  readonly email?: string
  readonly orgId?: string
  readonly orgName?: string
  readonly role?: string
  readonly projectId?: string
  readonly projectName?: string
}

// Nobody has to wait for this. It never rejects: the SDK logs a failure itself, and nothing here could react to one.
export const identifyCustomer = async (customerId: string, traits: CustomerTraits) => {
  if (!analyticsEnabled) return
  await identify(customerId, traits)
  // The SDK stores the ID once the server has answered, even where the account opted out in between. Told "denied" once
  // more, it deletes the ID again. setAnalyticsOptOut would skip that, as nothing changes.
  if (getTrackingConsent() === 'denied') setTrackingConsent('denied')
}

export const resetIdentity = () => {
  if (!analyticsEnabled) return
  reset()
}

// An account can object to all of this, as the privacy policy offers, and GetMe says whether it did. A "no" drops what
// waits to be sent and the ID this browser holds. The SDK keeps it here, so the next visit is silent before GetMe even
// answers. It outlasts a sign-out, until somebody who did not object signs in.
export const setAnalyticsOptOut = (optedOut: boolean) => {
  if (!analyticsEnabled) return
  const consent = optedOut ? 'denied' : 'granted'
  // The SDK stores what it is told, so it hears only of a change: nobody else gets an entry for this.
  if (getTrackingConsent() !== consent) setTrackingConsent(consent)
}
