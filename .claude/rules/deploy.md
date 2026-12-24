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

## Knip

`knip.jsonc`, run in CI after the build. It gates on unused files, unused/unlisted dependencies, and exports nothing imports.

- **Three zones are ignored: `src/api/genproto/`, `src/components/charts/`, `src/components/ui/`.** All are regenerated or re-added from a registry, so a finding in one is never something we would act on. The cost is that knip no longer reports dead *files* there either: `components/ui/{card,table,tabs,toggle-group}.tsx` were all found and deleted that way before the zone was ignored, and a future one won't be. Dead files are the lesser reason for the ignore in any case: un-ignoring `components/ui/` also reports ~44 unused exports that are legitimate registry API.
- **An ignored file still contributes dependency usage, unless nothing *reachable from an entry point* imports it.** Then knip never parses it, and a dependency only it pulls in reads as dead. Being imported is not enough, which is the trap: `@visx/pattern` needed a line in `ignoreDependencies` even though its importer `charts/visx-pattern.tsx` *is* imported, because the chain above it dead-ends: `pattern-preset.tsx` imports it, `bar-squares.tsx` imports that, and nothing imports `bar-squares.tsx`. bklit now vendors the patterns (`charts/patterns/`), so the dependency and the line are gone. `cmdk`, `react-day-picker` and `class-variance-authority` are equally exclusive to `components/ui/`, and need nothing, because app code imports the files that use them.
- **Don't add `src/components/shimmering-text.tsx` to `ignore`.** It is vendored, but it is reachable through the chart zone, so listing it earns a "Remove from ignore" config hint instead.
- **`ignoreExportsUsedInFile: true`.** Flipping it surfaces a second tier of ~35 `export` keywords on symbols only used in their own file, worth a periodic sweep, but not a gate: some are deliberate module API (`lib/granularity.ts`, `analytics/sanitize-url.ts`).
- `@bufbuild/protoc-gen-es` is also in `ignoreDependencies`: `buf.gen.yaml` runs it as a `local:` plugin binary, so there is no import site to find.
- `scripts/generate-themes.ts` needs no `entry` line: knip finds it through the `generate:themes` package script, and naming it as well earns a redundant-entry hint.

## Renovate

`renovate.json` bumps the two SDK versions the Overview setup snippets pin in `setup-platforms.ts`: the Script tab's CDN bundle and the Android tab's Gradle line. It runs regex managers only; Dependabot keeps `package.json`. Each matcher names its `const` line verbatim, so renaming a constant, or pinning another SDK, needs a matcher change too, or that version silently stops moving. A Renovate PR moves the version only: check the snippet still matches the SDK's README quickstart before merging.

## Files missing during a deploy

A deploy reaches Cloudflare's servers one by one, so for up to half a minute a page can name a script that the next server asked doesn't have yet. Pages used to answer with `index.html` and a 200, and the browser kept that under the script's name: a blank page that an ordinary refresh didn't fix. Sentry never hears of it, since none of the app runs.

- **`public/assets/404.html` makes a missing file a 404 that no browser keeps.** Pages sends the nearest `404.html` above a path it has no file for. Never add one at the top of `public/`: a page's address has no file either, so every one of them would become a 404.
- **`reloadWhenFilesArrive` (`index.html`) gets the page going again.** It asks past the browser for each file it has a wrong answer to, waits for the ones still missing and reloads, eight times at most and never offline, then leaves a message with Refresh. The count is one for the tab: with one for each file, files that took turns failing reloaded it for ever. It is inline because the app's own first script can be the missing one, and it still handles the 200, which another host may send.
- **The app waits for its stylesheet** (`stylesheetReady`, in `main.tsx`), though it can run without one: the reload would cut short what it had begun, such as a sign-in link that works once. The way to the demo needs no styles, so it neither waits nor reloads for them.
- **A file that loads later reloads the tab only if nobody is using it** (`lazyWithRetry`): no click, typing or Back since its page was opened, no open chat, no field on screen that someone typed in (Safari before 17.4 can't tell), every change answered by the server (`changesAnswered` in `network/transport.ts`), and not offline. After two seconds it shows the message, whether or not a reload can still come. The dev server never reloads for one.
- **A Content-Security-Policy can refuse the inline script**, so the app starts without it, and `lazyWithRetry` then reloads by itself, once in five minutes at most.
- **happy-dom loads no files**, so `startup-recovery.test.ts` runs the real script but fails the tags by hand. Check a change to it in browsers too, with each request landing on an old or a new build for some seconds. Holding back one file isn't enough: that hid how a reload in Safari asks for every file again, which used up every reload while the servers still differed.

## Source maps

`@sentry/vite-plugin` (`vite.config.ts`) uploads hidden source maps to Sentry when the build's environment has `SENTRY_AUTH_TOKEN` and `SENTRY_PROJECT`: the Cloudflare Pages build settings for production, never `.env`, which Vite doesn't load into `process.env`. An organization token names the org and its region itself. The maps never reach `dist`, and the release is the commit. Without a token the plugin is off and the build is byte-identical, so **CI never runs any of this**: a bump of the plugin, or of the `sentry` CLI it uploads through, is first exercised by a deploy.

- **The CLI misses a debug ID in backticks.** Since `sentry` 0.49 (plugin 11.12) the upload counts a chunk's debug ID only when the snippet quotes it, and Rolldown's minifier prints strings in backticks, so the CLI prepended a second snippet to every uploaded copy and shifted its map a line: the build said "Successfully uploaded" and no frame would have resolved. `quoteSentryDebugIds` swaps the quotes back after minification, one character for one so the maps hold, and fails the build if the snippet changes shape. Drop it once the CLI accepts backticks.
- **MapLibre's worker gets a map the plugin never sees.** Vite's worker build follows `build.sourcemap` but runs none of the app's plugins, so `filesToDeleteAfterUpload` removes it.
- **A transform of ours has to return a map**, or `map: null` when it moves no line (`alignYDomainToAxisTicks`). Otherwise Rolldown warns `SOURCEMAP_BROKEN` and that file's frames resolve wrong.
- **Check a bump against the uploaded bytes, not the log.** Each uploaded chunk must equal the shipped one plus a trailing `//# debugId=` line, and its map must resolve a known string to its source line. The broken upload above logged success too.
- Nothing in the build reports telemetry: `telemetry: false` covers the plugin, `SENTRY_CLI_NO_TELEMETRY` the CLI.

## Air gap

A dashboard built with `VITE_AIR_GAP=true` contacts nothing on its own: its own origin and its API, plus any address its data or its members name. Without it, a build reaches what Pug hosts, as production does.

- **`VITE_AIR_GAP` opts out.** Exactly `true`, trimmed, turns off what Pug hosts: the theme catalog on `themes.pug.sh`, `favicons.pug.sh`, the changelog feed on `docs.pug.sh` (What's new, even where `VITE_CHANGELOG_ENABLED` turns it on), and the `pug.sh` and `docs.pug.sh` preconnects, which `scripts/preconnect-links.ts` writes into `index.html` at build time. Anything else, unset included, reaches them.
- **`VITE_THEME_REPOSITORY` names the default repository**, in place of `themes.pug.sh`: an https address with an optional path. It works with the air gap on, so an internal repository can be the default, and a bad one is ignored with one console warning. `defaultRepository()` (`theme/repository.ts`) gives the address or null. "None" is never `''`: `themeFileUrl('', ...)` builds a same-origin path, and `parseThemeFileUrl('', url)` matches anything starting with `/`. A theme's file is built from the `repository` its catalog entry carries, so no write path can see a null.
- **The air gap covers only what Pug hosts unasked.** What a deployment names itself still applies with it on: a repository address, `VITE_MAP_ASSETS_URL`, a Sentry DSN, dogfooding keys, a Turnstile key. So does an address in customer data: `IdentityAvatar` and markdown tiles load an https URL with no click, which keeps internal picture hosts working, and on a network with partial egress that request goes out. The promise is "nothing on its own". The hard guarantee is a Content-Security-Policy on the web server that serves the dashboard.
- **Read the switch beside the host, in one expression:** `(import.meta.env.VITE_AIR_GAP ?? '').trim() === 'true' ? null : 'https://...'`. Vite inlines the value and the minifier drops the branch, so an air-gapped bundle holds no address. A shared `airGapped()` from another module keeps the host in the bundle, because the call isn't inlined. That is why the read repeats.
- **Never judge a bundle built without `VITE_API_BASE_URL`.** With none, `network/transport.ts` compiles to an unconditional `throw`, the bundler drops everything after it, and hosts vanish for the wrong reason. CI's build sets it for that reason, beside `VITE_AIR_GAP`.
- **Two guards, because the next outside host will arrive quietly, in a useful feature.** `scripts/outside-hosts.test.ts` makes every origin in our own source say why it's safe. `bun run check:air-gap` fails a `dist` holding `themes.pug.sh`, `favicons.pug.sh`, `docs.pug.sh/changelog` (by path: the rest of the docs host is only linked to) or a preconnect. A check of every host in the bundle wouldn't work: `dist` holds dozens of dependency strings that make no request.
