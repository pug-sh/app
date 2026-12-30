---
paths:
  - "src/analytics/**"
  - "src/hooks/use-copy-to-clipboard.ts"
  - "src/main.tsx"
---

# Our own analytics

The dashboard reports its use to Pug through `@pug-sh/browser`, as a customer's site would. It is off unless `VITE_PUG_PROJECT_ID` and `VITE_PUG_PUBLIC_KEY` are both set, so dev sends nothing. `initAnalytics()` runs once at module scope in `main.tsx`, not in an effect.

- pug.sh (`../pug-site`) and docs.pug.sh report to the same project, so one report can cover all three. **They share no identity with the dashboard.** The privacy policy promises it, so both run cookieless and `crossSubdomainTracking` stays off here.
- **`data-pug-no-capture` on `<main>` has to stay.** Autocapture sends a clicked element's text and a link's `href`, and everything under `<main>` is customer data. It works through `closest()`, so anything drawn outside `<main>` needs its own.
- **`sanitizeUrl` drops the whole query string**, not a list of names. `ef` and `pf` carry filter values and `/magic-link` a live token, and a name left off a list fails silently. IDs in a path are masked too: a profile's is another company's customer, and a share's is a credential. The SDK reads `$utm*` itself, so campaigns survive.
- **`maskEvent` (`beforeSend`) must not throw**, since a throw drops the whole event, and has to pass `''` through as it is.
- **`trackingConsent` has to start as `'granted'` in `init()`, and `persist` stays too**: the SDK then remembers an account that opted out, so its next visit is silent from the first event. The SDK defaults to `'cookieless'`, where `identify()` does nothing. Nothing errors, and every signed-in session goes anonymous.
- **Identity is the customer ID, and the email is a trait on it. Don't swap them.** A profile can't be renamed, so an address as its ID strands the profile when someone changes theirs. A demo session is never identified, or every visitor becomes one person.

## Events

- **A property is a category, a count or one of our own object IDs.** Never a key, a filter value, a theme's URL, an email or anything a customer typed.
- `trackFeature({ featureId, featureName })` sends `feature_used`. It has to be called by hand: the marker on `<main>` blanks a button's text, and an icon button is captured as `svg`. Call it in the atom, so every entry point counts.
- `useCopyToClipboard`'s `copy(text, context?)` tracks only when given a `context` label, and never sends the text. A site that copies a secret passes none.
