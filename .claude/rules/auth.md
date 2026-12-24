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

## Affiliate referral

Sign-up and checkout send the affiliate referral this browser arrived with (`affiliateReferral`, `lib/affiliate.ts`) on `CompleteMagicLink`, `CompleteOIDCSignIn` and `CreateCheckoutSession`. The backend decides whether an org keeps it (its `docs/architecture/affiliates.md` has the program), so the dashboard sends it whenever it has one.

- **Another site sets the cookie.** Endorsely's script on pug.sh writes `endorsely_referral` with `Domain=pug.sh`. The dashboard loads no Endorsely script, so an affiliate's link must point at pug.sh, and a self-hosted build sends nothing.
- **A bad cookie is dropped, not sent.** The field caps at 64 characters and the transport checks a sign-in before sending it, so a longer value would fail the sign-in rather than go unattributed. The helper sends only the backend's shape (`^[A-Za-z0-9_-]{1,64}$`), read as the script reads it: the first cookie of the name, `null` as none.
- **No referral is `undefined`, not `''`**, which explicit presence would send as a set field.

## Backend Auth Model

- JWT in `sub` claim = customerID (not email)
- Org + project auto-created on signup
- Unauthenticated sign-in: magic link (`/magic-link?token=...`), a server-configured OIDC provider (`/oauth/callback`, Authorization Code + PKCE), or an org's SSO connection (`/oauth/callback/<connectionId>`, found through `DiscoverSignIn`). Google uses the same generic OIDC path.
- External sign-in: fetch safe provider settings from `GetAuthConfig`; every provider, including Google, uses Authorization Code + PKCE and `/oauth/callback`. A connection isn't in `GetAuthConfig`, so its config rides the redirect in sessionStorage, and the callback refuses a code that lands on another path (OAuth mix-up). The callback sends `providerId` (or `connectionId`), code, PKCE verifier, redirect URI, and nonce to `CompleteOIDCSignIn`; the server performs the token exchange, so provider secrets and tokens never enter the dashboard.
- Dashboard endpoints need JWT (handled by interceptor)
- Project-scoped endpoints need JWT + `x-project-id` header
- SDK endpoints (devices, events, profiles) use API key auth; not called from this frontend
- An in-tab sign-in can switch accounts (a signed-in visitor opening another account's magic link), which is why `applySessionAtom` resets the workspace in the same pass as the token: `/magic-link` and `/oauth/callback` navigate into the app in the same tick, and a workspace still standing then has `ProjectRedirect` send the new account to the old one's project ("Project not found"). `WorkspaceBootstrap`'s switch effect is for another tab's sign-in, and skips a workspace that is already idle, since a second reset would cancel the bootstrap the first one restarted. `App.test.tsx` "signing in as someone else in this tab" guards it.

## Turnstile

`RequestMagicLink` and `SignInWithEmail` carry a Cloudflare Turnstile token when `GetAuthConfig` returns a `turnstileSiteKey`. Without a key nothing changes: no script, no widget, an empty token. `auth/turnstile.ts` loads the API and `auth/use-turnstile.ts` drives the one widget on the sign-in page.

- **`api.js` loads from `challenges.cloudflare.com`, never from a bundled or self-hosted copy.** Cloudflare breaks a proxied or cached one. It loads only on the sign-in page and only with a key, so a deployment with the check off never contacts Cloudflare. A Content-Security-Policy added later must allow that origin for scripts and frames.
- **With a key, `take()` never lets a request go out without a token.** It waits for one that isn't ready. It resets the widget as it hands one out, because a token works once and a wrong password spends it too. It returns `null` when the widget errors or can't load.
- **The refusals are mapped on the code, like OAuth's, but only on an error that carries a detail.** On these two RPCs only the check answers `PermissionDenied` (`TURNSTILE_FAILED`) or `Unavailable` (`TURNSTILE_UNAVAILABLE`), but Connect turns a proxy's bare 403 or 429/502/503/504 into the same codes. The server's own refusal always carries an `ErrorInfo` detail, and a status-derived error never does. A `PermissionDenied` fetches the config again. That covers a page opened before the keys were set or rotated, and a failed first fetch.
- **The widget is `interaction-only`**, an empty box until Cloudflare wants a click, and an empty box adds no gap to the form's `space-y` stack. Cloudflare's test site keys work on localhost with the dummy secrets in the backend's `.env.example`, since a real secret refuses their tokens: `1x00000000000000000000AA` always passes, `3x00000000000000000000FF` forces the click.

## Saved accounts

The sign-in page leads with the accounts that signed in on this browser, one row each, as Cloudflare's does: the newest marked Last used, a click to sign in again, an X button to forget it. `auth/saved-accounts.ts` keeps them (at most 5, in localStorage), `auth/saved-account-rows.tsx` draws them, and `auth/saved-accounts-screen.tsx` is the view around them.

- **Two keys, because a sign-in doesn't know its email.** `pug:session-sign-in` records how this session was made and for which customer; `pug:saved-accounts` holds the rows. Only GetMe returns the address, so `fetchMeAtom` saves the row once a GetMe for that customer lands. Sign-out and a refused refresh drop the record and keep the row.
- **The sign-in atoms start their own GetMe.** The account menu isn't mounted on a phone and analytics may be off, so nothing else is sure to ask. It sets `loading` first, which makes it the menu's request rather than a second one.
- **The write atoms read storage fresh.** Nothing keeps the stored atoms mounted while someone is signed in, and another tab may have saved an account since. A refused write (a full quota) never fails a sign-in; the row just isn't saved.
- **An invite keeps a saved method.** It arrives as an email link whatever the account normally uses, so it moves a saved row to the top without switching it to links, which would mail a Google account on every later click.
- **A row repeats how its account last signed in.** A provider row goes straight to its provider, without DiscoverSignIn, with the address as `login_hint` and no `domain`, so a gmail.com address never gets Google's `hd`. An SSO row finds its connection again through DiscoverSignIn, and takes the email path when it's gone. An email-link row runs Continue, with its discovery, Turnstile and every refusal. An email-link or SSO row whose address the form's own check refuses opens the form on that error, where Continue would show it. A password row opens the form with the address set and the password focused. A provider the config no longer lists, or a config that didn't load, opens the form with the address and sends nothing.
- **A row brings only its address to the form, and a forgotten account leaves nothing behind.** A row resets the form before it sets its address, so a password typed for another account isn't sent with it. Forgetting an account clears the form and any error too: on a shared computer, that is what forgetting is for.
- **The saved view keeps its own Turnstile container.** The page has one widget, drawn into whichever view's container is mounted, and an email-link row asks for its token from the saved view. Without one there no widget renders, so `take()` waits for a token that never comes and the row spins for good. The "waits for verification" test in `sign-in.test.tsx` guards it.
- **The saved view carries `data-pug-no-capture`**, since it sits outside `<main>` and every row names an address.
- **The demo is never saved.** It signs everyone in as one shared viewer, and its sign-in drops any earlier record.

## MCP connections

Claude, ChatGPT and other MCP clients send people to `/oauth/authorize` (`pages/oauth-authorize.tsx`) to connect. The path is the backend's: it publishes the dashboard's URL plus `/oauth/authorize` as its OAuth authorization endpoint, so the route can't move on this side alone (its `docs/architecture/mcp-oauth.md` has the design). Settings > Account lists and revokes what was approved (`settings/account/ai-connections.tsx`).

- **The consent page mounts no workspace.** App draws it on the auth canvas, after the signed-out check and before org selection, never through the router, whose catch-all `ProjectRedirect` would drop the client's query. It lists every project itself, so `mountsWorkspace` skips `WorkspaceBootstrap` and `LandingPreload` there, as on `/shared/`, and tells the theme and analytics identity not to wait for one. A signed-out visitor signs in at the same URL. An OIDC sign-in started there, a configured provider's or an SSO connection's, saves the URL (`pendingOIDCReturn` in `auth/oidc.ts`, 10 minutes) and the callback returns to it, across the second sign-in the SSO screen can start too.
- **An app is named by its host.** `clientName` is whatever the client's metadata document says; `clientHost` is where Pug fetched that document from. So the consent heading and the connected apps lead with the host and show the name in small print.
- **Allow approves the request the page described**, kept in the view beside the server's answer, not whatever the address holds by the time it is pressed.
- **Every URL back to the client is the server's** (Allow, Cancel, a bad request's way back), followed with `location.replace` and only when https or http on a loopback host. The page never builds one.
- **Refusals are told apart by their `ErrorInfo` reason**, read by `errorReason` (`lib/rpc-error.ts`) straight off the wire, since `google.rpc.ErrorInfo` isn't generated here. Only `MCP_AUTHORIZATION_INVALID` has a way back, in its `AuthorizationError` detail.
- **Its form never renders in a frame.** `public/_headers` denies framing `/oauth/authorize`; Cloudflare's asset server matches those rules on the request path, so they reach the SPA fallback. The page refuses a frame itself as well, for a server that sends no such headers.
- **It names the person, their orgs and projects outside `<main>`**, so it carries its own capture marker.
- **AI connections is gone from Account where `ListGrants` says OAuth is off**, and kept with a load error anywhere else. An `Unimplemented` from a backend without the service drops it too, but only same-origin: CORS is mounted per service, so across origins that backend's 404 fails the preflight and reads as `Unknown`, as it does for Billing and SSO. Ship the backend first.

## Demo

The read-only demo signs everyone in as one shared viewer (`demoSignInAtom`), and runs only on its own origin (demo.pug.sh), so entering it never costs a signed-in visitor their session.

- **One build serves both origins** once `VITE_DEMO_ORIGIN` and `VITE_APP_ORIGIN` are two different http(s) origins (otherwise the demo is off, with a console warning once either one or `VITE_DEMO_ENABLED` is set), and `isDemoHost()` (`auth/demo.ts`) tells them apart. localStorage is per origin, so a demo session on the demo's origin can never replace a real one. The demo's origin has no sign-in: a signed-out visitor gets a demo session on whatever page they opened, "Sign up free" links to the app's origin, and the demo viewer gets no Sign out, since it would only start the demo again. A dead demo session re-mints there, so the transport skips its "sign in again" toast. The demo's origin has to be in the backend's `PUG_CORS_ORIGINS` before the variables are set.
- **The app's `/demo` only hands off to it**, query included (campaign tags), and never touches the session. It stays because marketing links point at it. A load of it leaves from `main.tsx` before React mounts: a session's first requests can refresh its token, and leaving mid-refresh strands the old one, which the backend reads as reuse and revokes the session. App's own hand-off only serves the sign-in page's link. Anywhere else `/demo` is an ordinary path, so with either variable unset there is no demo at all (locally, `http://demo.localhost:5173` serves as the demo's origin), and the sign-in page's `VITE_DEMO_ENABLED` link stays hidden.
- **The app's origin still holds demo sessions minted before the split** (2026-10-22). A refresh token slides for 90 days, so there the banner's "Sign up free" still signs out to the sign-in page.

`App.test.tsx` "the demo" has a test for each bullet; `auth/demo.test.ts` covers the variables.

Crawlers are kept off the demo's origin, because each load they render mints a demo session (Google's renderers minted thousands a day in October 2026). Both origins get the same `public/robots.txt`, so `functions/robots.txt.ts`, a Cloudflare Pages Function, answers `Disallow: /` on the demo's origin and hands every other host the static file. It reads the same two variables, which Pages also passes to Functions.

The Pages project's production `*.pages.dev` alias serves the same build under another name, so `public/_headers` sends it `X-Robots-Tag: noindex`; previews get that header from Cloudflare by default. Deindexing takes the noindex, not a `Disallow`: Google keeps a blocked URL in its index, since it can never fetch the page to see the header. `_headers` doesn't reach a Function's response, so a route moved into `functions/` has to set the header itself.
