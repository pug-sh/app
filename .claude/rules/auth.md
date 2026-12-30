---
paths:
  - "src/auth/**"
  - "src/pages/{sign-in,magic-link,oauth-authorize,oauth-callback,demo,select-org}*"
  - "src/pages/routegen/settings/account/**"
  - "src/components/demo-banner.tsx"
  - "src/lib/affiliate*"
  - "functions/**"
  - "public/_headers"
---

# Sign-in and sessions

- The JWT's `sub` is the customer ID, never the email. Signing up makes an org and a project.
- There are four ways in: an email link (`/magic-link`), a password, a provider from `GetAuthConfig` (`/oauth/callback`, Google among them), and an org's SSO connection (`/oauth/callback/<connectionId>`, found with `DiscoverSignIn`). The last two are OIDC, Authorization Code with PKCE.
- The server exchanges the code, so no provider secret or token reaches the dashboard. A callback refuses a code that lands on another path.
- **`applySessionAtom` resets the workspace in the same pass as the token.** A sign-in can switch accounts in one tab, and a workspace still standing then sends the new account to the old one's project.
- SDK endpoints use API keys and are never called from here.

## Turnstile

`RequestMagicLink` and `SignInWithEmail` carry a token when `GetAuthConfig` returns a `turnstileSiteKey`. Without a key there is no script and no widget.

- `api.js` loads from `challenges.cloudflare.com`, never from a copy: Cloudflare breaks a proxied or cached one. A Content-Security-Policy has to allow that origin for scripts and frames.
- With a key, `take()` never lets a request go out without a token. It resets the widget as it hands one out, since a token works once and a wrong password spends it too.
- **A refusal counts as Turnstile's only when it carries an `ErrorInfo` detail.** Connect turns a proxy's bare 403 or 503 into the same codes.
- Cloudflare's test keys work on localhost with the dummy secrets in the backend's `.env.example`: `1x00000000000000000000AA` always passes, and `3x00000000000000000000FF` forces the click.

## Saved accounts

The sign-in page leads with the accounts that signed in on this browser, at most 5 (`saved-accounts.ts`).

- There are two keys because a sign-in doesn't know its email. `pug:session-sign-in` says how this session was made, and `pug:saved-accounts` holds the rows. `fetchMeAtom` saves the row once `GetMe` lands.
- An invite keeps a row's saved method, since it arrives as an email link whatever the account uses.
- **A row brings only its address to the form.** The form is reset first, so a password typed for another account isn't sent with it. Forgetting an account clears the form too.
- **The saved view keeps a Turnstile container of its own.** Without one, `take()` waits for a token that never comes and the row spins for good.
- The demo is never saved.

## Email links

`/magic-link` opens sign-in links and invites. It looks a link up with `DescribeMagicLink`, which uses nothing up, and asks before it uses it (`link-question.ts`).

- It doesn't ask about a sign-in link that was asked for in this browser (`requested-link.ts`) or is for the account signed in here, nor about an invite for that account to an org it is in already.
- **No failure signs in.** Only `Unimplemented` from `DescribeMagicLink` itself does, since that is a server older than the question.
- Staying comes first where the link would switch the account, and never waits. A button that uses the link is off for its first second.
- The names on it were typed by other people: each stands in a `<bdi>`, without line breaks or direction marks.
- It never renders in a frame, like the consent page.

## The consent page for MCP clients

Claude, ChatGPT and other clients send people to `/oauth/authorize`. The backend publishes that address, so it can't move on this side alone (its `docs/architecture/mcp-oauth.md` has the design). Settings > Account lists and revokes what was approved.

- App draws it outside the router, whose catch-all would drop the client's query, and it mounts no workspace.
- **An app is named by its host**, with its own name in small print: the name is whatever its document says.
- Allow approves the request the page described, not whatever the address holds by the time it is pressed.
- Every URL back to the client is the server's, followed only when it is https, or http on a loopback host.
- It never renders in a frame: `public/_headers` denies it, and the page refuses one itself.
- Ship the backend first. An older one without the service fails the CORS preflight, which reads as `Unknown`.

## The demo

demo.pug.sh signs everyone in as one shared, read-only viewer. One build serves both origins once `VITE_DEMO_ORIGIN` and `VITE_APP_ORIGIN` are set and differ, and `isDemoHost()` tells them apart. Locally it is `http://demo.localhost:5173`.

- The demo's origin has to be in the backend's `PUG_CORS_ORIGINS` before the variables are set.
- **The app's `/demo` only hands off, from `main.tsx` before React mounts.** Leaving while a token refreshes strands the old one, which the backend reads as reuse, and it revokes the session.
- Crawlers are kept off the demo's origin (`functions/robots.txt.ts`), since every load they render mints a session.
- The project's `pages.dev` alias takes a noindex (`public/_headers`), not a `Disallow`: Google keeps a blocked address indexed. `_headers` doesn't reach a Function's response, so a route moved into `functions/` sets that header itself.

## Affiliate referral

- Endorsely's script on pug.sh sets the cookie, and the dashboard loads none of it, so an affiliate's link has to point at pug.sh. Sign-up and checkout send what `affiliateReferral` finds, and the backend decides (its `docs/architecture/affiliates.md`).
- A value outside the backend's shape is dropped, or it would fail the sign-in. No referral is `undefined`, never `''`, which would send as a set field.
