---
paths:
  - "vite.config.ts"
  - "index.html"
  - "src/main.tsx"
  - "src/lib/lazy*"
  - "src/theme/repository*"
  - "public/_headers"
  - "public/assets/**"
  - "knip.jsonc"
  - "renovate.json"
  - "src/pages/routegen/overview/setup-platforms.ts"
  - "scripts/{check-air-gap,preconnect-links,outside-hosts}*"
  - ".github/workflows/**"
  - ".env.example"
---

# Build and deploy

## Files missing during a deploy

A deploy reaches Cloudflare's servers one by one, so for up to half a minute a page can name a script that the next server asked doesn't have yet.

- **`public/assets/404.html` makes a missing file a 404 that no browser keeps.** Without it the server answers with `index.html` and a 200, and the browser keeps that as the script. Never add one at the top of `public/`: a page's address has no file either, so every page would become a 404.
- **`reloadWhenFilesArrive` (`index.html`) gets the page going again**, eight reloads at most for the tab, then a message. It is inline because the app's own first script can be the missing one. A Content-Security-Policy can refuse it, so the app has to start without it.
- **The app waits for its stylesheet** (`stylesheetReady`), or the reload would cut short what it had begun, such as a sign-in link that works once. It waits for the chosen language's file too, but never reloads for that: it opens in English (`translation.md`).
- A file that loads later reloads the tab only if nobody is using it (`lazyWithRetry`).
- **Check a change here in real browsers, with each request landing on an old or a new build for some seconds.** happy-dom loads no files. Holding back one file isn't enough: that hid how a reload in Safari asks for every file again, which used up every reload.

## Source maps

`@sentry/vite-plugin` uploads hidden maps when the build has `SENTRY_AUTH_TOKEN` and `SENTRY_PROJECT`, which are Cloudflare Pages build settings for production, never `.env`. **CI never runs any of this**, so a bump of the plugin, or of the `sentry` CLI it uploads through, is first exercised by a deploy.

- **Check a bump against the uploaded bytes, not the log**, which said success for a broken upload too. Each uploaded chunk must equal the shipped one plus a trailing `//# debugId=` line, and its map must resolve a known string to its source line.
- `quoteSentryDebugIds` is there because the CLI misses a debug ID in backticks. Drop it once the CLI accepts them.
- A transform of ours returns a map, or `map: null` when it moves no line. Otherwise that file's frames resolve wrong.

## Air gap

A dashboard built with `VITE_AIR_GAP=true` contacts nothing on its own: only its own origin, its API, and addresses its data or its members name.

- It turns off what Pug hosts: the theme catalog, `favicons.pug.sh`, the changelog feed and the preconnects to pug.sh. What a deployment names itself still applies, such as its API, `VITE_THEME_REPOSITORY`, `VITE_MAP_ASSETS_URL`, a Sentry DSN or a Turnstile key. The hard guarantee is a Content-Security-Policy on the server that serves it.
- **Read the switch beside the host, in one expression:** `(import.meta.env.VITE_AIR_GAP ?? '').trim() === 'true' ? null : 'https://...'`. Vite inlines the value and the minifier drops the branch. A shared `airGapped()` from another module keeps the host in the bundle.
- `defaultRepository()` (`theme/repository.ts`) gives an address or null, never `''`, which builds same-origin paths and matches anything.
- A new outside host fails `scripts/outside-hosts.test.ts` until it says why it's safe. `bun run check:air-gap` fails a `dist` that holds one of Pug's.
- **Never judge a bundle built without `VITE_API_BASE_URL`.** The transport compiles to a `throw`, the bundler drops what follows, and hosts vanish for the wrong reason.

## Knip

`knip.jsonc` says why each entry is there. It ignores `src/api/genproto/`, `src/components/charts/` and `src/components/ui/`, so a dead file in those goes unreported.

- A file it ignores still counts as using its dependencies, but only when something reachable from an entry point imports it. If a dependency only vendored code uses reads as unused, check that chain before adding it to `ignoreDependencies`.
- Don't add `src/components/shimmering-text.tsx` to `ignore`. It is reachable through the charts, so listing it earns a hint to remove it.

## Renovate

`renovate.json` bumps the two SDK versions the setup snippets pin (`setup-platforms.ts`), and Dependabot keeps `package.json`.

- Each matcher names its `const` line word for word. Rename a constant, or pin another SDK, and that version silently stops moving until the matcher changes too.
- Its pull request moves the version only. Check the snippet against the SDK's README before merging.
