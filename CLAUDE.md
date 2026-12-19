# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Dashboard frontend for Pug: an analytics + communication platform (similar to CleverTap). Built for growth managers. React + Vite + TypeScript. Talks to the backend via ConnectRPC (JSON).

## Commands

```sh
bun run dev        # Start dev server (Vite)
bun run build      # Type-check + production build (tsc -b && vite build)
bun run generate   # Regenerate TypeScript proto types from backend protos
bun run generate:themes # Regenerate built-in theme CSS (from src/theme/presets) + the theme JSON Schema (from src/theme/format.ts)
bun run format     # Biome formatter (format only)
bun run lint       # Biome check: format + lint + import organization (safe fixes)
bun run lint:ci    # Biome check, reporting only; never writes (what CI runs)
bun run test       # Vitest, single run
bun run test:watch # Vitest, watch mode
bun run knip       # Knip: unused files, exports and dependencies (CI gate)
bun run check:air-gap # Fail a dist that reaches a host Pug runs (CI gate, on a build with VITE_AIR_GAP=true)
```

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

## Tests

Vitest + happy-dom + Testing Library, in `src/**/*.test.{ts,tsx}` next to the code they cover. `.github/workflows/ci.yml` runs lint, typecheck/build, and tests on every PR. `tsc -b` type-checks test files too (`tsconfig.app.json` includes all of `src`), so a broken test type fails the build.

This is a young suite covering load-order and state bugs, not a coverage regime. What's worth knowing before adding to it:

- **A regression test must be shown to fail against the unfixed code.** Break the fix, watch it go red, restore. Several of these looked right and passed against the bug; a React-timing test in particular is easy to write so that it can't observe the thing it's named after.
- **Test through the structure that produces the bug.** The default-project race only reproduces when `ProjectRedirect` renders inside a `Switch`: rendered bare it never unmounts and self-corrects, passing either way.
- **The environment has to install its own storage.** Node 25 defines inert `localStorage`/`sessionStorage` globals, and vitest won't overwrite a global that already exists, so happy-dom's real Storage never lands. `src/test/setup.ts` puts it back; don't assume the environment did.
- **No test reaches the network.** `src/test/setup.ts` replaces `fetch` with one that rejects: the theme pickers ask `themes.pug.sh` for the catalog when they mount, and happy-dom's fetch is a real HTTP client. Stub it per test; `serveByUrl` (`src/test/serve.ts`) answers by URL, so the catalog's request doesn't get a theme file's answer. `vitest.config.ts` clears `VITE_AIR_GAP`, `VITE_THEME_REPOSITORY` and `VITE_CHANGELOG_ENABLED`, so a developer's `.env` can't change the result: a test that needs one stubs it with `vi.stubEnv`.
- **happy-dom leaves a cancelled animation's promise unhandled.** The Web Animations spec marks it handled, so `src/test/setup.ts` does too: Motion cancels animations routinely (the vendored y axis fades its labels on every data change), and each one would otherwise fail the run with an `AbortError` while every test passes. No test needs `MotionGlobalConfig.skipAnimations` for it.
- **A second mount is not a reload.** The theme atoms read storage at import (`getOnInit`), so a second `mount()` in one file first renders the import's values, and storage's arrive a render later, when the atoms mount. `reload` in `theme-applier.test.tsx` hands its first render what a real load would have read; without it, a first-render assertion checks the import, not the load it's named after.
- **Fake the RPC atoms, not the transport** (`vi.mock('@/api/rpc', ...)`); a hand-held `batchGet` lets a test decide when a call resolves, which is the only way to land a response into a workspace that has moved on.
- **Mount a page that suspends on data inside `await act(async () => ...)`.** RTL's `render` is a synchronous act: a page suspending there on an atom's promise leaves its retry in an act queue React drops, and the retry lane's placeholder callback is reused forever, so the page never renders. A lazy chunk's own first suspend is safe, so a sync render passes until an earlier test in the file loads the chunk (the sign-in page, in `App.test.tsx`).

## Proto Code Generation

Proto definitions live in `proto/`, a gitignored symlink to the pug backend checkout at `$GOPATH/src/github.com/pug-sh/pug/proto` (recreate with `ln -sfn "$(go env GOPATH)/src/github.com/pug-sh/pug/proto" proto`). Generated TypeScript goes to `src/api/genproto/`; these files are tracked in the repo, so commit the regenerated output. After backend proto changes, run `bun run generate` and commit the diff. A new event kind then fails `event-cards/every-kind-draws.test.ts` until `event-cards/heroes.ts` gives it a hero, and a new hero type fails the type check until `event-cards/hero-views.tsx` draws it. The test fills every field of each kind with a sample value, so an event that sends only some of them can still miss its drawing; its card then shows its family's icon, which the same test requires of every kind sent with nothing. A family is a proto file (`commerce_events.proto`), so a new file fails it until `event-cards/families.ts` lists the file and `hero-views.tsx` gives the family an icon. The `--include-imports` flag is required for dependency types (buf/validate, common/v1).

## Architecture

### State Management: Jotai atoms for shared state

All *shared* state is Jotai atoms. No React Context, no Redux. Pattern:

- **RPC clients** are atoms: `atom(get => createClient(Service, get(transportAtom)))` in `src/api/rpc.ts`
- **Async operations** use write atoms: `atom(null, async (get, set) => { ... })`
- **Persistent state** uses `atomWithStorage` (JWT token, theme preference)

State only one page reads is not shared state and stays in `useState` (see Page Decomposition below).

### ConnectRPC Transport

`src/network/transport.ts` builds three transports: `transportAtom`, `publicTransportAtom` (no credentials: the auth service and shared dashboards) and the refresh client's own. Interceptors, outermost first:

1. **authBearer** (`transportAtom` only): sets the Authorization header from the JWT, refreshing an expired one first. No per-call `{ headers }` needed for auth. A refresh holds the `pug-refresh` Web Lock and reads both tokens from storage once it has it, so a tab that waited takes the pair the tab before it stored instead of presenting the token that tab spent. The server forgives one repeat of a refresh token, within a minute of its rotation, and revokes the whole session on any other: the lock is what keeps a third tab, or a long wait, from ending it. The forgiven repeat covers an answer lost on the way, so a refresh times out at 15 s and asks once more, inside the lock, after a failure that may have reached the server. It also covers a tab whose storage read runs ahead of the previous tab's write, which the lock alone can't rule out. Without a secure context (a self-hosted build on plain http) there is no lock, and tabs rely on that one repeat.
2. **protovalidate**: validates outgoing unary messages (streams are skipped) against their buf.validate constraints before sending. A violation throws `Code.Unknown`, which `rpcErrorMessage` swaps for the caller's wording.
3. **reportFaults**: innermost, so it sees what fetch and the server return, and reports a failure (see Error reporting).

For project-scoped endpoints (campaigns, insights), pass `{ headers }` from `projectHeaderAtom` which only contains `x-project-id`. Auth is automatic.

**A rule can only name an enum from a file in `validationRegistry`.** CEL copies the registry when the validator is made, so a missing file fails as `unresolved attribute`, and only on the inputs that reach it: a `$` key passed while every custom property's value lookup failed, because CEL's `||` drops the error. That is a rule the build can't evaluate, so the transport reports it. `transport.test.ts` walks every generated rule; when it fails after `bun run generate`, add the file it names to the registry.

### Error reporting

`reportError` (`analytics/sentry.ts`) sends an error to Sentry unless the browser is offline or it is a ConnectError outside `FAULTS` (Unknown, Internal, Unavailable, DeadlineExceeded, DataLoss). Any other code is an answer the server meant to give, or a cancelled call. Unavailable also carries a few deliberate answers (the demo switched off, a sign-in provider down), reported because a proxy's 503 looks the same.

- **The transport reports requests itself**, tagged `rpc` (`Service/Method`): `reportFaults` a request that failed, and `protovalidate` one it refused, since forms check their input first and a refusal there is a form that let bad input through.
- **A screen's report of the same failure sends nothing.** The caller holds the very object Sentry captured, and Sentry skips an object it has seen, so any catch can call `reportError` (`toastRPCError` does). Wrapping a ConnectError in a new one before reporting it counts it twice.
- **One failure reaches Sentry only through a screen's report, untagged:** a stream's error after its response (the Profiles list).
- **An aborted call's error is read off its signal**, as Connect does for the caller: a deadline that fires while the body is read rejects in Chromium with a plain AbortError, which alone reads as `Canceled`.
- **A request that got no answer is one issue, whichever call made it.** Fetch rejects with a bare `TypeError` when nothing gets through, and never says why: the visitor's connection, an extension, or an error page from Cloudflare or a load balancer in front of the API, which carries no CORS headers, so the page can't read it. Sentry groups on the stack, which runs out to the caller, so each call site opened its own issue for the one condition (the first, on 2026-12-04, was the Overview's schema). `reportFaults` gives them one fingerprint and keeps the `rpc` tag: a trickle on that issue is visitors' networks, a spike is an outage. It reads the raw error, not a ConnectError's cause, because Connect wraps every rejection, a bug's `TypeError` included, so past the transport the two look alike.
- **A refusal the user can act on is not reported.** Share throws `ExportRefused` (`lib/capture-chart.ts`) for a chart too large to export, and shows it without reporting it.

### File-Based Routing

Pages live in `src/pages/routegen/<name>/index.page.tsx`. Vite's `import.meta.glob` auto-discovers them at build time. No manual route registration.

- `routegen/campaigns/index.page.tsx` serves `/campaigns`
- `routegen/campaigns/[id]/index.page.tsx` serves `/campaigns/:id` (dynamic segments)
- Co-located files (atoms, helpers) next to `index.page.tsx` are not routed
- A page that draws more than one view under its own address lists itself in `VIEW_TAILS` (`pages/routes.ts`), which adds an optional segment to its route: a session's Journey is `/sessions/:sessionId/journey`. A child page of its own would be a second route, and moving between them would remount the page and load the session again.

Feature-local modules should stay with the owning feature:

- `src/pages/routegen/<feature>/` for page-specific helpers/constants/components
- `src/components/event-filters/` for event-filter-specific logic and models
- `src/lib/` only for code genuinely shared across multiple features

Do not move feature-specific helpers into `src/lib/` just because they are "pure TS".

Sign-in page is outside `routegen/` since it's unauthenticated.

### Page Decomposition

When a page file (`index.page.tsx`) grows too large, decompose it by extracting **components** and **pure helper modules**, not by wrapping every cluster of state in a custom hook. Keep the page's own `useState`/`useMemo`/`useCallback` inline. The Insights page is the reference: ~430 lines with ~30 inline hooks, split into `content.tsx` (component), `controls.tsx` (components), `helpers.ts` (pure fns), `constants.ts`, and zero custom state hooks.

- **Components**: presentational chunks (`dashboard-header.tsx`, `dashboard-canvas.tsx`, `resume-banner.tsx`). Co-locate them next to `index.page.tsx`. A component may take the whole hook return as a prop, typed `ReturnType<typeof useThatHook>`, to avoid re-listing two dozen props.
- **Pure helpers**: deterministic functions and constants (`controls-helpers.ts`, `draft-state.ts`). No React.

Custom hooks (`use-*.ts`) are reserved for **reusable behavior**, not per-page state:

- Cross-feature behavior lives in `src/hooks/` (`use-mobile`, `use-relative-time`, `use-debounced-query`, `use-event-filters`).
- A feature-local hook is justified only for a genuinely cohesive, self-contained unit: a keyboard-shortcut binder (`use-editor-shortcuts.ts`) or a complex state machine (`use-dashboard-editor.ts`: edit mode, draft persistence, tile mutations). Do not split a single page into several thin state hooks (`use-page-data`, `use-page-controls`, `use-page-delete`); fold that state back into the page.

### UI Components: shadcn/ui (default style)

Standard shadcn/ui with default Base UI primitives. Uses `render` prop for composition (not `asChild`):

```tsx
<SidebarMenuButton render={<Link href="/overview" />}>
```

Update components: `bunx shadcn@latest add <component> --overwrite`

### Charts: vendored, never edit

`src/components/charts/` is third-party code vendored from the `@bklit` shadcn registry (declared in `components.json`), pulled with `bunx shadcn@latest add @bklit/<component> --overwrite`. Keeping it identical to upstream is what makes an upgrade a re-run of that command instead of a manual merge.

Every chart renders through it: trends area, line and bar (`insights/charts/{area,line,bar}-chart.tsx`) plus the funnel (`insights/charts/funnel-chart.tsx`). **recharts is gone**, and with it `components/ui/chart.tsx`; don't reintroduce either. **So is visx**: upstream moved to d3 (bklit#320), so our own scale, curve and the pie's arcs import `d3-scale` / `d3-shape` too. The vendored funnel draws exactly one funnel, so a breakdown renders as small multiples (one taper per split) rather than grouped series; that shape difference is the reason the wrapper, not the chart, owns the layout.

**Log scale and zero-baseline are gone.** The vendored shell hardcodes `scaleLinear` (`y-axis-scales.ts`) and tweens the y-domain itself, so both tile options were dropped from the format panel and the render path. `VisualizationOptions.logScale` / `zeroBaseline` still exist on the proto and may sit `true` on tiles saved before the migration; they are vestigial and silently ignored. Don't re-add the checkboxes without first solving a non-linear scale in the wrapper (a data-space transform plus a matching y-tick formatter); zero-baseline needs nothing, since the domain already pins `[0, max]` for non-negative data.

- **Never edit anything under `src/components/charts/`, or `src/components/shimmering-text.tsx`.** The registry drops that one dependency outside the directory, so the vendored zone is the directory *plus* that file. A local fix there is silently overwritten by the next re-add, and any drift turns an upgrade into a manual three-way merge. The directory currently matches upstream byte for byte; `git diff src/components/charts/` after an add should be empty, and anything else is either collateral to revert or a real upstream change to read.
- **Customize by wrapping.** Build a wrapper next to the feature that owns it and compose the vendored chart through props / `className`. Series colors come from `getSeriesColor()` (see Insights Color System) and are passed in, never hardcoded upstream. `useVendoredChartPrep` (`insights/charts/common.ts`) holds the prep all three wrappers share: keyed rows, tooltip rows, and the three date formatters (axis, pill and the tooltip box's title; the pill always carries the day an hour bucket lands on, while the axis stays terse and adds the day only when the window crosses one; see the label-uniqueness rule below).
- Both paths are excluded from Biome (`files.includes` in `biome.json`) so the formatter can't rewrite them either. The registry's style (double quotes, semicolons) is expected there and is not a violation. `shimmering-text.tsx` is the trap: it sits in our namespace but is not ours.
- **The reveal starts in the first frame.** Until the 2026-10-24 pull the shell mounted in `ready`, series drawn and reveal clip open, and started the reveal from an effect, so every area, line and bar chart flashed its data before wiping it, and a `useRevealGate` hid each wrapper until the shell's first `onPhaseChange`. Upstream now mounts straight into `revealing` (`resolveInitialChartPhase`), so the gate is gone; `reveal-first-frame.test.tsx` reads the reveal clip's width in the first commit and again once it opens, so it goes red if an add brings the old start back or leaves the clip shut.
- **No `scale` or `zoom` above a chart.** Upstream's date pill measures in layout pixels since the 2026-12-19 pull, so its label no longer clips under one, but the notes rail still places its hover with `getBoundingClientRect` (`hoverBucket` in `insights/charts/annotation-layer.tsx`), which counts an ancestor transform, and a scale takes the type under the 12px floor. That is why `PILL_SCALING` (`insights/charts/date-labels.tsx`) shrinks the pill's type and padding instead of scaling it.
- **The chart's edges are ours.** Upstream's 40px sides held the y labels on the left and, on the right, only the last date label, centred on the last bucket and hanging half a label past the plot, so the plot hugged its labels and ended well short of the tile. `CHART_MARGIN.right` is 13 now: it only has to clear the hover dot's 13px halo (it clips at the chart's edge in a tile), because the wrappers keep everything else inside the chart. The left is sized per chart to its widest y label (`useChartMargin` in `insights/charts/common.ts` reruns the shell's target domain, the bar chart's own for bars, as the build patch below leaves it, and `Y_TICK_COUNT`), so the widest label sits flush with the chart's left edge: a fixed 40px column left a short axis (`8`) indented in room kept for a longer one and clipped `100,000`. Two things keep the labels inside that column: the glyph table is in 12px and is scaled by the root font size, because `text-xs` is rem and follows the browser's font size setting, and a column that narrows waits out the y-domain tween (`DEFAULT_Y_DOMAIN_TWEEN_MS`): the axis swaps to the new labels at once but fades the old ones out, and its column clips them. The gap after the y labels is sized to match the band after the plot, margin plus a tile's 17px of padding and border. Equal is the point: a narrower gap was still reported as the right side being roomier. Our `YAxis` (`insights/charts/y-axis.tsx`) passes it as upstream's `labelGap` (`Y_LABEL_GAP`), so the labels stay put and the plot moves off them. A bar chart's end buckets sit half a bucket in from the plot's edges (upstream's `barEdgeInset`, on by default), so no bar hangs over the y labels or past the right edge; `bar-edge-overhang.test.tsx` goes red with it off. Upstream sizes a bar to its bucket, so the wrapper caps it (`maxBarSize`), or a chart of one or two buckets draws slabs. Our `XAxis` re-provides `xScale` clamped so the end labels land inside the chart, and picks the ticks itself (`pickAxisTicks`: the smallest constant stride whose labels clear each other at their clamped positions), handing upstream only those rows as holes in `data` so its evenness scorer never runs. That scorer ignored label width and could take one tick more than asked, which overlapped hourly labels like `Oct 16 12:00`; `axis-tick-fit.test.tsx` renders both charts across widths to guard it. Our `ChartTooltip` passes `showDatePill={false}` and draws the pill itself around the vendored `DateTicker`, clamped in CSS: upstream's centres on the hovered bucket and never clamps, so the tile clipped it at both ends even at 40px. Its newer options (`datePillStyle`, `datePillClassName`, the `datePill` renderer) all style the inside of a box whose `left` and `translateX(-50%)` are fixed, so none of them can clamp it. Upstream's axis fades the labels under the pill only while its own pill is registered and tints them otherwise, so our `XAxis` passes `hoverEffect="fade"`. `chart-edges.test.tsx` guards the label column and all three; drop our pill once upstream clamps its own.
- **The y-domain is patched in the build.** Upstream pads it a tenth past the peak (`resolveTimeSeriesYDomain`, and `resolveComposedBarValueDomain` for bars) and rounds it at d3's default ten ticks (`niceYDomain`'s bare `.nice()`) while its `YAxis` and `Grid` label five, so most plots topped out well above the data in an unlabelled strip. `alignYDomainToAxisTicks` in `vite.config.ts` drops the padding and rounds at 6, the `Y_TICK_COUNT` (`insights/charts/common.ts`) that our `YAxis` wrapper, every wrapper's `Grid` and `useChartMargin` use, so a plot always ends on a labelled line just above its peak, with 5 to 10 labels. The accepted cost: a peak exactly on a round number touches the top line. The files on disk stay upstream's and the transform throws if a literal moves, so an add that changes them fails the build instead of silently undoing the patch. Change the count in both places together: `insights/charts/y-domain-top.test.ts` goes red if they disagree or the patch is off.
- **Prefer a vendored component over a local one, and re-check on every add.** The registry gained a `YAxis` after we had hand-rolled one, and adopting it deleted our file along with its whole failure mode: ours drew SVG `<text>` at negative x and depended on `displayName` surviving minification to stay outside the series reveal clip, while upstream portals HTML and sidesteps that entirely. It also tweens tick position with the y-domain, taking the labels themselves from the settled domain (bklit#306). Pass `formatValue`, not upstream's `formatLargeNumbers`: that only ever divides by 1000, so 1.2M renders `1200k`. The wrappers pass `yTickFormatter ?? compactNumber`. The 2026-12-19 pull retired three more workarounds that way: `barEdgeInset` replaced the empty row we padded each end of a bar chart's data with (and the hover that skipped it), `labelGap` the context our `YAxis` re-provided to narrow its label column, and `Line`'s `strokeDasharray` the gate that held back a compare series' dash tail until its y-domain and height settled, since the tail's overlay re-measures on its own deps only.

**No file in the vendored zone is edited on disk. Keep it that way.** There used to be two patches, and every `add` reverted them (silently, in the case of the date labels). Both are now solved from outside, so re-running an add is safe. If you hit something that looks like it needs a vendored edit, these are the three shapes of answer that worked:

1. **A broken import path: satisfy the path instead of changing it.** `chart-loading-label.tsx` used to import `"../components/shimmering-text"`, valid only in the registry author's `src/charts/` layout; at our target (`components/charts/`) it resolved to `components/components/`. Rather than rewrite the import, a re-export at `src/components/components/shimmering-text.ts` satisfied it, never needing reapplying, until bklit fixed the path (bklit#268) and the 2026-10-24 pull deleted the shim.
2. **Missing behaviour: re-provide the chart context.** Upstream computes x labels internally with `shortDateFmt` (`Intl.DateTimeFormat("en-US", ...)`), browser-local and granularity-blind. Since bklit#240 both consumers also take the labels as a prop (`XAxis labels`, `ChartTooltip dateLabels`); the override predates that, and the axis wrapper needs the context anyway for its clamped `xScale` and tick rows. The labels reach both consumers (axis and tooltip) through `dateLabels` on the chart context, and `ChartStableContext` is exported, so `insights/charts/date-labels.tsx` wraps `XAxis` and `ChartTooltip` in a provider that overrides that one field. Bucket labels must render in the project's reporting zone to match the server's bucket boundaries, and vary by granularity or every hour bucket reads `Jul 19`. The tooltip box's title is the one date the context can't reach: upstream formats it from the hovered point with `weekdayDateFmt`, browser-local, so our `ChartTooltip` draws the box through `content` with a reporting-zone title (`vendored-date-labels.test.tsx` checks it from UTC+14, where no other zone shares the day).
3. **An upstream bug with no seam: rewrite it in the build, not in the file, and report it upstream.** Two charts of one type on a page used to share a hardcoded reveal `<clipPath id>`, so `url(#id)` cropped the later chart to the first one's rect. A `vite.config.ts` transform swapped the literal for `useId()` at build time (files on disk untouched, so an add couldn't revert it, and it threw if the literal moved) until bklit scoped the id itself (bklit#232) and the transform was dropped. `insights/charts/vendored-clip-id.test.tsx` stays as the guard: the crop is invisible whenever the two plots are the same size, and every add pulls whatever upstream ships. The y-domain patch above is the live instance.

Three things make the date-label override work:

- The axis wrappers keep `displayName = 'XAxis'` / `'YAxis'`, so the shell files them with its own axes. Set it explicitly; minification mangles the function name. Both axes portal HTML out of the SVG, so a wrong name can't put their labels inside the series reveal clip.
- **An axis label is the tick's identity, so it has to be unique.** `buildDataAlignedTicks` (vendored `x-axis.tsx`) skips any tick whose label text it has already drawn, so a duplicate costs that tick. A rolling 24h window floors to 25 hourly buckets whose first and last both read `16:00`, so a bare clock loses the last one. `formatAxisDate` takes `withDay`, which `useVendoredChartPrep` sets via `spansMultipleDays`, so hour labels carry the day once the window crosses one; single-day windows stay terse. Don't simplify them back to a bare `HH:MM`.
- **A tooltip label gets at most two space-separated tokens.** Up to 60 buckets the hover pill uses `DateTickerInner` (`tooltip/date-ticker.tsx`), which splits the label on `" "`, renders `parts[0]` as the scrolling month column and `parts[1]` as the day column, and **drops everything after**: `Jul 22, 02:00` displayed as `Jul 22,`, and a WEEK label `Jul 13 - Jul 19` as `Jul 13`. Above 60 buckets `DateTickerCompact` prints the label whole, which is why this looks fine on long hourly ranges and breaks on short ones. Two helpers in `insights/charts/helpers.ts` keep labels inside that grammar, and which one you want depends on whether the label has a month to hoist: `asTickerLabel` NBSP-joins everything after the month so the two columns read `Jul` + `22, 02:00`, while `asWholeTickerLabel` NBSP-joins the whole string into one column. Ranges need the latter: they already name their own months.

Two files guard the override across all three charts, both stubbing `ParentSize` from the vendored `chart-parent-size.tsx` because happy-dom reports the container as 0 by 0 and without a size the chart renders nothing and every assertion passes vacuously: `insights/charts/vendored-date-labels.test.tsx` (axis labels land in the project reporting zone, plus the hover-pill scaling) and `insights/charts/vendored-tooltip-date.test.tsx` (the pill carries the day as well as the clock time, and every non-padding label stays within the ticker's two-column grammar; the first version of that test asserted the label string only, which passed while the pill was visibly dropping the hour). Each surface re-provides the context independently, so each needs its own guard.

**Collateral still needs a manual revert after any add**; this part is not solved. `git diff` the whole tree, since an add reaches past the component's directory:

- `src/index.css` gets re-broken every time. Through the 2026-10-17 pull that meant `--chart-line-primary: var(----chart-line-primary)` mappings with a doubled prefix that silently killed every utility built on them; bklit fixed the prefix (bklit#268), and the 2026-10-24 and 2026-10-31 adds wrote 19 `@theme` mappings instead, some pointing a token at itself, and the 2026-12-19 one 24, with legend, segment and marker tokens. All three also wrote blocks re-pinning the chart tokens to bklit's own values. Those are theme tokens now. The `.dark` re-pin is dead CSS, since the generated `:root.dark` outranks a bare `.dark`, but the `:root` one is live: it lands after the generated light `:root` at equal specificity and greys out `--chart-1` to `--chart-5`. Every hunk is a regression; revert the file.
- `src/lib/utils.ts` gets rewritten (quote style, and `cn` from an arrow to a `function` declaration). `bun run lint` repairs the formatting; the arrow needs reverting by hand.
- The add also rewrites files its registry entry never lists (`composed-chart` rewrote `line-chart.tsx`) and adds dependencies no vendored file imports (`@number-flow/react`), which knip then fails on, but never removes one the zone stopped importing (the six `@visx/*` packages outlived the move to d3). The registry lists d3 without its types, which visx used to bring along: `@types/d3-array`, `-scale` and `-shape` are our devDependencies, and a d3 package new to the zone needs its `@types` too or `tsc` fails. Check `package.json` too.

### Design Aesthetic

Light and minimal. This is a deliberate design direction; do not add visual or interaction weight:

- **No Cards**: use section divider headers (see below) instead of wrapping content in Card components
- **No nested menus**: no DropdownMenuSub, no multi-level popover trees. Use flat inline interactions: expand/collapse in-place, inline inputs, single-level dropdowns at most
- **No modals for simple actions**: inline editing, inline create forms, confirmation via button state (not confirm dialogs)
- **No external CDN dependencies** for UI assets: bundle or self-host everything. Two exceptions: Turnstile's `api.js` (see Turnstile), and theme files (see Themes): data, not code, fetched only while something names them or a theme picker is open. What Pug hosts, `themes.pug.sh` and `favicons.pug.sh`, can be turned off (see Air gap)
- **12px is the type floor.** `text-xs` is the smallest size in the UI; there is no `text-[11px]`, `text-[10px]`, or `text-[9px]` (all 121 uses were retired). It matches the vendored charts, which label axes at `text-xs` and set tooltip values at `text-sm`. Micro-labels get their emphasis from `uppercase tracking-wider text-muted-foreground`, not from shrinking.
- **Corners stay soft**: `--radius: 0.625rem`, ramp at 8/10/12/16px. A tightening to 6px was tried and reverted; the soft corners are the intended look. The trap if you do retune them: the `--radius-sm/md/lg/xl` ramp in `@theme inline` is **hardcoded, not derived from `--radius`**, and `rounded-md`/`rounded-lg` (115 uses between them) read from the ramp. Only `rounded-2xl/3xl/4xl` derive. Changing `--radius` alone will look like it did nothing.

### Typography

UI sans is **Inter** (`@fontsource-variable/inter`, `wght` **100 to 900**), mono is **Geist Mono** (`@fontsource-variable/geist-mono`, `wght` 100 to 900). npm packages imported at the top of `src/index.css` and bundled; no CDN, nothing in `public/`. Lineage: Apfel Grotezk, then Figtree + JetBrains Mono, Geist, Onest, back to Figtree, and Inter since the 2026-11-04 restyle, paired with Geist Mono and set on a real weight ladder.

**The brief was "airy", and that is a measurable property: bench it, don't eyeball it.** Rasterise a sample at a *fixed cap height* (not a fixed px size, or a small-on-the-body face wins by cheating) and count covered subpixels: ink-per-area is the texture weight, advance-per-cap is the letterfit. That bench is how Geist was ruled out as too tight; it also correctly identified Work Sans as the airiest, which was then rejected on looks, so the bench narrows the field, it does not pick the winner. Two traps: `canvas.measureText` silently falls back for a face the browser has not loaded, and an unused `@font-face` is never fetched: `await document.fonts.load(...)` every candidate first or every row comes back identical. Then check the numerals separately (`font-variant-numeric: tabular-nums` really collapsing to one advance, `0` distinguishable from `O`, `1` from `I`); an airy face that fails those is unusable on a data surface.

- **Headings carry no weight. Every heading and every display size is 400; weight is reserved for labels and controls.** Size, ink tier and tracking make something a heading; `font-medium` (500) marks a *label*: table headers, buttons, section captions, chips. That split is the rule; a bold heading is the exception that doesn't exist here. Weight that reads as emphasis at 14px reads as heft at 24px+, where size already carries it.
- **It is enforced in `@layer base`, not per call site**: `h1/h2/h3` and `.text-xl/2xl/3xl/4xl/5xl` (plus `.markdown-body :is(h1,h2,h3)`) all set `font-weight: 400`, so new headings and new large text are right by default. **Utilities beat `@layer base`**, so a weight class on a heading or a display size silently opts out of the rule. Two greps should stay empty: `grep -E 'text-(xl|2xl|3xl|4xl|5xl)' src --include=*.tsx | grep font-` and the same over `<h1|h2|h3` lines. `font-semibold`/`font-bold` are unused in app code. `<strong>`/`<b>` are pinned to 500 in `@layer base` too; nothing in app code emits them, but snarkdown turns `**x**` into `<strong>` in markdown tiles, so the UA's 700 was the last bold reaching the screen.
- **`--font-weight-medium: 500`** in `@theme inline`, so the `font-medium` sites (labels, table headers, buttons, section captions) are a real step above body. This reverses a long-standing pin to 400: it dated from Apfel shipping no 500 cut and was kept on the first Figtree adoption because its real 500 read heavy at these sizes. So the whole system is two weights: 400 for everything that is read, 500 for everything that is a label or a control. This matters beyond typography: before the 2026-07-27 revamp *nothing* had weight contrast, so hierarchy rested entirely on ink brightness, which is half of why dark read flat. The ladder is also what buys headroom to run the dark ink dimmer.
- Reverting the pin to 400 was tried on 2026-07-27 and undone again; if it comes up a third time, the thing to watch is table headers and section captions, which lose their only differentiator from body text.
- **Large type is tracked in, but only just.** `h1/h2/h3` set `-0.014em`; `.text-3xl/4xl/5xl` set `-0.018em` in `@layer base` so any large text is right by default. Text spacing is drawn for 14px and a 36px figure needs the gaps closed, but overdo it and an airy face stops being one, which is why these are half what a tight grotesque wanted. Utilities beat the base layer, so a `tracking-tight` at the call site still wins.
- **`tabular-nums` is load-bearing.** Inter ships real tabular figures (its default digits span about 1.6 times in width); keep it on numeric columns and live-updating values or they reflow as they tick.
- **Axis-tick fitting is calibrated to the face.** `AXIS_LABEL_PX_PER_CHAR` (`insights/charts/helpers.ts`) is the face's *widest* realistic label (Inter: an all-digit clock at 7.0px/char hinted and a short date like `May 22` at 7.1, vs 5 to 6 for a spaced label), not its average: fitting to the average overprints exactly the labels that are hardest to read. **Re-measure it on every face change**; it has read 6.5 / 7.2 / 6.7 / 7.0 / 7.0 across five faces, and the old 6.5 for Figtree was measured against the *average* label rather than the worst one. The y labels' glyph table beside it (`Y_LABEL_GLYPH_PX`) needs the same, and has to stay an upper bound over hinted *and* unhinted advances (Linux rounds Inter's `0` up to 8px, and its `.`, `,` and `K` run past whole pixels): the y label column is sized from it, so an underestimate clips the label.
- **The share-card renderer embeds the font separately and will not error if you forget it.** `lib/capture-chart.ts` loads the SVG through an `<img>`, which cannot see the page's `@font-face`, so it fetches the woff2 via a Vite `?url` import and inlines it as a base64 `@font-face` built in a template string. Changing `--font-sans` means also updating `FONT_FAMILY`, the import path, **and the `font-weight` range** in that string: **each face declares its own axis** (Inter's is `100 900`; Figtree's started at 300), so a copied-over range renders the export off-weight. Get it wrong and exported tiles fall back to system sans or render off-weight, silently, and only in the export.

### Emoji: Twemoji only

All emoji shown in the UI must use [Twemoji](https://github.com/jdecked/twemoji) (the maintained fork of Twitter's), self-hosted under `public/twemoji/`. Do not render native Unicode emoji in JSX and do not load Twemoji from a CDN.

- **The set:** Leo (`leo twemoji`, in pug-sh/leo) keeps `public/twemoji/` at Twemoji's newest release, with `src/lib/twemoji-manifest.txt`, the stem of each emoji that has a file. It checks every Monday and opens a `Sync Twemoji to <version>` pull request when a picture differs. Never add, rename or edit a file there by hand: Leo's next run opens a pull request to undo it. `public/twemoji/NOTICE.md` names the release and commit, and carries the CC BY 4.0 credit.
- **File names:** resolve every file through `twemojiSrc()` in `src/lib/twemoji.ts`. `twemojiStem` follows Twemoji's rule (code points in lowercase hex joined by `-`, U+FE0F dropped unless the emoji holds a zero-width joiner), and `twemojiPath` puts country flags, exactly two regional indicators, under `flags/`. A mis-named file 404s silently, since the `<img>` is `aria-hidden`; `src/lib/twemoji-manifest.test.ts` checks every stem against its file. Leo has the folder rule too, and the second copy of eye in speech bubble that `NOTICE.md` explains (`internal/twemoji`), so change either in both repos.
- **Tile icons:** `TwemojiIcon` (`src/components/twemoji-icon.tsx`); the editable palette is `TILE_ICON_EMOJIS` in `src/lib/twemoji.ts`, written as `\u{...}` escapes (wrapped with a "no icon" entry in `src/pages/routegen/dashboards/tile-icons.ts`).
- **Country flags:** `CountryFlag` / `LocationLabel` (`src/components/country-flag.tsx`), resolved via `twemojiFlagSrc()` in `src/lib/twemoji.ts`.
- **Emoji people write or pick:** `TwemojiImg` draws one and `TwemojiText` a text that may hold some (`src/components/twemoji-img.tsx`). The emoji is the image's alt text, so a screen reader says it and a copy of the text keeps it. `EmojiButton` (`src/components/emoji-picker/`) lets someone pick one, with the names in `emojibase-data`. An emoji from the server can be newer than this build, so check `TWEMOJI_STEMS` and fall back, as `noteEmoji` does.
- **Upgrading:** merge Leo's pull request. When Leo refuses a release, such as one with an SVG that does more than draw, it opens a `Twemoji sync failed` issue here instead. The server refuses an emoji its own copy of the manifest lacks (`internal/core/annotations/twemoji.txt` in pug), so merge and deploy that copy's update first. The picker offers a new emoji once `emojibase-data` has it too.

Filter operator symbols (`=`, the not-equal sign, the check mark, etc.) are typography, not Twemoji; leave those as plain text unless explicitly moving them to the emoji system.

### Brand icons: self-hosted, no icon dependency

Browser, OS and device marks on profiles and events. **The `devicon` package is gone**: it covered
four browsers, shipped the *retired* Firefox logo (which we were already overriding), and its
`linux-original` was a 194KB gradient-mesh Tux being painted into a 16px box, five times the weight
of every other icon combined. Everything is self-hosted now.

- **Assets:** `public/brands/` (browser/OS), mapped in `src/lib/brand-icon-assets.ts`. That object
  is the source of truth for both the names and the paths (`BrandIconName = keyof typeof
  BRAND_ICON_ASSETS`), so the two cannot drift and adding a brand is one entry. It does **not**
  prove a path resolves: `public/` is copied verbatim and never enters the module graph, so a typo
  or a renamed file is an `<img>` that 404s silently behind `aria-hidden` and still clears `tsc`,
  `vite build`, `knip` and `biome`. **`brand-icon-assets.test.ts` is that check**: it walks both
  directions (every mapped path exists, case-exact; no orphan files), requires each brand file to be
  named after its key, so two swapped paths fail, and requires a fill in every SVG. It covers
  `public/sdk/` too, whose language/framework marks are plain literals on `Platform.icon` in
  `setup-platforms.ts` with no type guarantee of their own.
- **Mapping:** `src/lib/brand-icons.ts`: string heuristics over the `$browser`, `$os`, `$device`
  auto-properties.
- **Components:** `BrandIcon` / `UnknownBrowserIcon` / `BotBrowserIcon` (`src/components/brand-icon.tsx`),
  `BrowserLabel` / `OsLabel` / `DeviceLabel` / `PlatformLabel` (`src/components/platform-label.tsx`).
- Named **brand**, not platform: `Platform` already means two different things here: the SDK target
  in `setup-platforms.ts` (web/script/node/flutter) and browser+OS+device in `platform-label.tsx`.

**`$browser` is an open set, so the table can never be finished.** It is whatever the browser
declares in `navigator.userAgentData.brands` (`sdk-web/src/parsers.ts`), or a ua-parser family
normalized by the backend (`internal/useragent/normalize.go`), normally a clean name like
`"Google Chrome"` or `"Brave"`, though the resolver keeps raw-UA tokens as a backstop. An unlisted browser falls through to `null`, not to Chrome. Anything
unmatched renders `UnknownBrowserIcon`, a neutral globe; that branch is reached routinely and is
the point. On a row flagged `bot` the same slot takes `BotBrowserIcon` instead.

**A bot is marked in two places, and only one of them is the icon.** `PlatformLabel` /
`PlatformStackLabel` / `PlatformTooltip` take a `bot` prop that swaps the *unknown* glyph for a
robot, so a **recognised** browser keeps its real mark, which matters because half of bot detection
is ASN-based and tags an ordinary `Google Chrome` from a datacenter range (`HeadlessChrome` resolves
to the Chrome mark too). Those rows say nothing in the icon slot, so `PlatformTooltip` also prints a
plain **Automated** item: that is the only signal a datacenter Chrome carries, and the only one a
screen reader reaches. Per-event the flag is `botOf()` (`lib/auto-properties.ts`, reading `$bot`,
present only on tagged rows); per-profile it is `activity.bot`, which is true only when *every*
counted event was tagged.

**A named browser owns the icon slot outright, so the neutral glyph is not a last resort.** The single-icon
labels (`PlatformLabel`, `PlatformStackLabel`) read the OS mark *only* when no browser is named;
they used to chain `resolveBrowserIcon(browser) ?? resolveOsIcon(os)`, which quietly handed an
unrecognised browser the OS glyph and never reached the globe, so an Epiphany row on Linux drew Tux. An
OS-only row still gets its OS mark; what it never gets is the globe, which would claim a browser the
row doesn't name. That also means an OS-only row shows no bot glyph, bot or not. Guarded by
`platform-label.test.tsx`, which pins the glyph by lucide's `lucide-*` class rather than by "an svg
rendered": the slot now has two possible glyphs, and asserting mere presence let an inverted ternary
pass green.

**Ordering in `resolveBrowserIcon` is load-bearing; do not alphabetise it.** The `edg/`, `crios`,
`fxios`, `opr/`, `ucweb` and `samsungbrowser` tokens exist for a raw UA reaching us unnormalized, and
a raw UA names the derivative *alongside* Chrome and Safari: `Chrome/120 ... Safari/537.36 OPR/106`.
So **every branch that names a specific brand has to sit above the generic `chrome`/`safari` pair**,
or its raw-UA token is unreachable: Opera, UC and Samsung Internet each drew Chrome, and Firefox iOS
drew Safari, for exactly that reason. `chrome` above `safari` is the same rule, since every Chromium
UA ends in `Safari`. Clean family names cannot catch a reorder, which is why `brand-icons.test.ts`
pins the whole order with raw UA strings.

Some tokens are deliberately narrower than the brand name, because a raw UA also names the handset,
the build and other apps, and each would misfire if widened. Each is pinned by its own test:

- `samsung` is matched as `samsung internet`/`samsungbrowser`: a plain Chrome UA carries the handset
  (`SAMSUNG SM-S918B`), and from above the `chrome` branch a bare `samsung` turns Chrome-on-a-Galaxy
  into Samsung Internet.
- Edge's and Opera's UA tokens keep their slash (`edg/`, `opr/`), and Edge's family name is matched
  from the start of the string: `motorola edge 40` is a handset, and `OPR6.170623.012` an Android 8
  build ID.
- Messenger is matched only on Meta's own tags (`fban/messenger`, `fb_iab/messenger`) and its family
  name: every WeChat UA carries `MicroMessenger`.
- Facebook's family name is matched whole (`^facebook\b`): Meta's crawlers carry the word too
  (`FacebookBot`, a `facebook.com` URL in their raw UAs), and falling through keeps a bot row's robot.
- `uc` is two letters that sit inside `DuckDuckGo`, kept right by both the multi-token guard *and*
  DuckDuckGo's earlier branch.

Known gap, same shape but not an ordering fix: Yandex and Coc Coc match only their clean family
names, so their raw UAs (`YaBrowser/...`, `coc_coc_browser/...`) still fall through to Chrome. Closing
it means adding those tokens, not moving the branches.

`android` stays **last** for the opposite reason: a Chrome-on-Android UA names the platform in the
same string, so from higher up it would claim every Android row.

**In-app browsers sit first.** The backend's parse names one after its app (`Instagram`, `Facebook`,
`Facebook Messenger`), and its raw UA names the engine too. Messenger stays above Facebook: both its
family and its raw `FBAN`/`FB_IAB` tags contain Facebook's tokens. On Android the SDK's client hints
can win instead and name the WebView (`Android WebView`, the Android mark), not the app, so an app's
traffic can read both ways; the dashboard never sees the UA, so only the SDK or the backend can fix that.

Two substring traps, both guarded by tests in `brand-icons.test.ts`:

- **`'ios'` must stay word-anchored.** `"kaios".includes("ios")` is true, so KaiOS (a Firefox OS
  descendant with no Apple lineage) drew the Apple glyph. The other tokens *in that function* stay
  unanchored because they also run against `$device` model strings, where a trailing `\b` would
  reject `"iPhone15,3"`; `APPLE_DESKTOP_MODEL` and `ANDROID_BRAND_MODEL` further down are anchored,
  for the opposite reason. **`isMobileOS` (`lib/format.ts`) still matches `ios` unanchored, and
  should**: KaiOS *is* mobile, and anchoring it would label a feature phone "Desktop". The fix
  belongs in `resolveDeviceIcon`, which must not read "mobile and not Apple" as Android; a named OS
  it has no glyph for stays iconless.
- **ChromeOS matches on the full `"chrome os"`, never a bare `chrome`**: that would also swallow the
  four `Chromecast *` OS families. It reuses the Chrome mark deliberately: ChromeOS has no square
  logo of its own. Every Linux distro resolves to Tux; the backend collapses those families anyway.

**Licensing is the real constraint when adding an icon, and it is not the source's headline
licence.** Simple Icons is CC0 *as a project* but says outright that its icons are not: the per-icon
`license` field in its `data/simple-icons.json` is the thing to read, and it turned up CC-BY-SA-3.0
on Debian and CC-BY-3.0 on Android. Wikimedia Commons is worse: its Ubuntu logo is GPLv3, its Debian
CC-BY-SA, and the obvious Tux hit is GPLv2. **Copyleft on a bundled asset is the thing to avoid**;
prefer public domain, then attribution-only, and record every source in `public/brands/NOTICE.md`
(served, because CC-BY attribution should be discoverable). The Debian/Ubuntu/Fedora glyphs were
dropped for exactly this reason: they were unreachable code carrying real obligations.

Practical sourcing notes:

- [browser-logos](https://github.com/alrra/browser-logos) is the best browser set, but only some entries ship SVG (Samsung Internet and UC
  do; Yandex, Tor, Silk and Opera Mini are PNG-only). Its Safari is the macOS *app icon*, with a
  gradient background plate that reads as a light tile on the dark canvas; use the flat mark.
- **A Simple Icons path has no `fill`.** It inherits `currentColor`, which an `<img>` cannot provide,
  so it renders solid black unless you inject the brand hex.
- **Tint for both canvases, and don't trade away the identity to get there.** Linux's published
  `#FCC624` is illegible on light, but a flat gold Tux is also just wrong, since Tux is
  black/white/yellow. The authentic full-colour Larry Ewing Tux reads *better* than any flat tint on
  both, including the deepest dark surface, because the white belly carries the silhouette. Its 31
  `<filter>` elements were stripped: blur and shading passes invisible at 16px but recomputed on
  every paint, in tables that render hundreds of rows.
- **Verify against the dark surface ladder, not one flat canvas**: a dark glyph fails on `--sidebar`
  (`0.158`), not on the average surface.

**GNOME Web reports as `Safari 60.5` on Linux, and that is not our bug.** Epiphany returns
WebKitGTK's default UA verbatim (`ephy_user_agent_get()`, no application name), and WebKitGTK builds
a Safari UA on purpose for site compatibility, hardcoding an inflated `Version/60.5` to dodge sites
that discriminate against older Safari. ua-parser *has* Epiphany rules; they never fire because no
`Epiphany/` token is sent. Real Safari is at ~18 to 26, so **a "Safari 60.5" row on Linux is
WebKitGTK**, distinguishable in the data, just not by name. Fixing it belongs in the backend's UA
parser, if anywhere.

Section divider header pattern:

```tsx
<div className='flex items-center gap-2 mb-2'>
  <span className='text-xs font-medium text-muted-foreground uppercase tracking-wider'>Section Title</span>
  <div className='flex-1 h-px bg-border' />
  <span className='text-xs text-muted-foreground'>count</span>
</div>
```

Tables use plain `<table>` elements (not the Table component), with:

- Headers: `text-xs font-medium text-muted-foreground uppercase tracking-wider`
- Rows: `border-b border-border/50 transition-colors hover:bg-muted/40`
- Destructive/edit actions hidden until row hover (`opacity-0 group-hover:opacity-100`)

Empty states are minimal: a faded icon + one or two lines of text. No illustrations, no big CTAs, no onboarding wizards.

Event kinds use colored `Badge` with `getSeriesColor()` from `src/lib/event-colors.ts` (consistent palette across pages). IDs and codes use `font-mono`. Times use 24-hour clock, with `HoverSwap` to toggle between relative and absolute. Links use `text-primary hover:underline underline-offset-4`.

### Insights Color System

For Insights (event filters + charts), do **not** use index-based colors or `kindStyle()` colors.

- Single source of truth: `src/theme/data-palette.ts` (tables, groups, anchors); `src/lib/event-colors.ts` is the lookup
- Use `getSeriesColor(name, fallbackIndex)` to resolve colors
- Color assignment is name-based and deterministic: events in the semantic map get their assigned color, unmapped events get a stable hash-based fallback. Related events are manually grouped under the same hue.
- **Breakdowns are the exception:** splits by a dimension (`$os`, `$utmSource` and the like) are colored **by index** via `getIndexedColor(i)`, not by value name (applies to trends, funnel, and top-K series). Breakdown values carry no semantic identity, and name-based coloring fails them two ways: a series label naming an event and a value inherits the event's family hue (every `page_view`-by-`$os` split came out blue), and bare values hash-collide in the 12-color fallback (e.g. `github` / `newsletter` / `twitter`). Index assignment guarantees distinct, in-order palette hues. The trends `$others` overflow is the one split that takes no palette slot: `trendSeriesColor` (`insights/helpers.ts`) draws it in `OTHERS_SERIES_COLOR`, the muted ink the top-K list gives its `$others` row, because the slot it would take is often the palette's near-black last colour.
- Keep colors consistent across:
  - event row markers (A/B/C)
  - selected event chips
  - event dropdown dots
  - summary stat dots
  - line/area/bar/funnel series
  - chart tooltip indicators
- Retention cohort:
  - Heatmap cell colors stay value-intensity based
  - Cohort label markers should still use the shared series/family color mapping
- Theme adaptation: the base hexes are mid-tones that don't all read against either canvas (darkest vanish on dark, palest vanish on white), so `getSeriesColor` adapts them on the fly per theme: lift toward light on dark (`L' = 0.54 + 0.22 * L`, chroma capped at `0.165`, then **gamut-fitted**), cap lightness *and* chroma on light (`L' = min(L, 0.52)`, `C' = min(C, 0.14)`: pale hues darken to the 0.52 ceiling, the most vivid hues desaturate to the 0.14 ceiling so they don't shout against the near-grayscale UI, hues already under both caps pass through unchanged; the light chroma cap sits below the dark `0.165` because mid-lightness colors on white read as more saturated than lifted ones on dark); hue is preserved (so semantic families and the failure-red / success-green crossovers stay meaningful). Tune the bands in `theme/fit.ts`; do **not** add per-mode hexes. JS-driven because these are inline styles / SVG fills, not CSS vars: App pushes the active theme's compiled palette via `setSeriesPalette` during render, so badges + charts re-color on any theme change. Inline `getSeriesColor()` calls re-color for free, but any component that **memoizes** a derived palette (`useMemo`) must read `themeRevisionAtom` and list it in the memo deps, not `resolvedThemeAtom`, which two dark themes share. See `seriesColors` in `insights/index.page.tsx` and `dashboards/insight-tile-view.tsx`.
- **The dark lift must be gamut-fitted, and shallow.** `fitChroma` binary-searches chroma down until the colour fits sRGB, holding L and H. Without it `linearToByte` clamps each channel independently, which drops chroma *and* shifts hue while still returning a valid hex; nothing downstream notices. That silent clipping is what turned every dark series colour into a pastel (blue `#2563eb` asked for C 0.16 at L 0.78, where sRGB holds only 0.109, and landed as periwinkle). Two rules follow: **spend lift sparingly, because every point of it is chroma the hue can no longer hold** (sRGB's ceiling falls away toward white, blue first), and **a deep ground needs less lift anyway**. The band deliberately lands a rung *below* body ink so data never out-shouts the type.
- **The choropleth reads `--chart-1`, not `--primary`** (`dataHue` in `lib/maplibre.ts`). They are the same colour in light, but `--primary` is a fill tuned to carry white button text, so in dark it stays deep, and the map washes it over the canvas at opacities from 0.16, where a deep hue on a deep ground is mud. `--chart-1` is the per-mode data band. Any *data* surface painted with alpha wants the data band, not the action colour.

### Themes

Colours are data. A theme is a file in format v1 (`src/theme/format.ts`; JSON Schema in `schemas/theme/v1.json`, published at `https://themes.pug.sh/schema/v1.json`). Pug is the one built-in theme (`src/theme/presets/pug.ts`), and high contrast and colourblind-safe are modes of every theme, not themes of their own. The design and its reasoning are in `docs/superpowers/specs/2026-10-04-theme-engine-design.md` and `2026-10-14-theme-modes-design.md` (local; `docs/superpowers/` is gitignored).

- **A token registry computes what a theme leaves out** (`src/theme/registry.ts`, VSCode's colour-registry model). Roots (`background`, `primary`, the three semantic hues, `chart-1` to `chart-5`, the fixed ramps) fall back to the built-in for the mode and contrast level. Every other token has a formula whose parameters are measured from Pug at load, so applying the formulas to Pug's roots reproduces Pug, exactly. Three shapes keep that true of a hex palette. A step keeps Pug's contrast against its base, not its lightness gap, so a lighter dark canvas takes a smaller one. The dark sidebar is the exception: as the shell it sits no lighter than Pug's own, so a lighter dark page widens its step and the page panel still stands out; with Pug's small step, Clay's sidebar and page came out the same brown. A step off a grey base keeps its own tint, because white has no chroma to scale (taking a ratio off it multiplied a tinted canvas's chroma by thousands). And a derived token keeps Pug's hue offset from what it is drawn from, while an ink that lands on several grounds (`foreground`, `muted-foreground`, `faint`) is solved for the worst of them. `validate.test.ts` sweeps 432 partial themes across canvases, in all four modes, and requires zero warnings; keep it that way when you touch a formula.
- **The modes are personal, and computed for every theme.** A member sets contrast and colour vision for themselves, and those apply to whatever theme is showing. No project or reference can pin one. `modeInputs` (`theme/derive.ts`) turns a family, a polarity and an `AccessMode` into the colours and data the registry resolves, so a theme gets every mode with no work from its author.
  - A variant can hand-tune a mode under `modes` (`high-contrast`, `colourblind`). A block's values beat computed ones, and what's left falls to Pug's version of the mode. It's still format v1, since an older build only warns about the key. Both at once is always computed: a colourblind block's hues carry over and its other colours don't. A file marked `"contrast": "high"` says its colours already are, so its standard and high-contrast versions are the same, and a high-contrast block on it is ignored with a warning.
  - A value equal to Pug's counts as unset. Pug sets every token, so this is what leaves its own blocks exact. Neither its standard variant nor its high-contrast block states a breakdown list, so high contrast fits the chart defaults to its own canvas. A list added to the standard variant would leak into every high-contrast chart unless the block states one too.
  - High contrast sits on Pug High Contrast's grounds. `primary` and `destructive` take its lightness in the theme's hue, moving past it only as far as 7:1 needs: it clears 7:1 at Pug's hue, not at every hue. Text set on the canvas keeps its hue and lands at the higher of the registry's target and 115% of its own contrast. Chip and sidebar inks come from the registry, since their grounds don't exist yet when this runs.
  - Colourblind-safe moves status colours to Okabe-Ito hues, skipping any within 30 degrees of the link: Clay's errors go reddish-purple, and Pug's "good" goes bluish-green with high contrast on, where its link is blue. Each one is searched from its own contrast toward body text, so it can gain contrast, never lose it, and never pass body text. Good against bad comes first. Bad alone may pass body text, up to half again the contrast of body text (or of its own, where that's higher), and only when warning would otherwise sit within V14's line of good or bad: on light, soft body ink and the contrast floor can leave all three at one darkness, where yellow and red look alike, and darkening warning instead first runs into a protan's darker red. It fires for nearly half the light sweep and none of the dark one; on Pug it changes only light colourblind's error text. Chroma stays at least Pug's, or a grey status colour leaves the hue nothing to carry.
  - Outcome events take Pug Colourblind's two anchors in every theme, not the status hues: a chart has no link to step around, and those two are the pair that stays apart (0.145, against 0.028 with the status hues). A breakdown colour stays as hand-fitted unless the paper leaves it under the data floor. Moving the whole list bunches it on the palest dark canvases.
- **The values live in the presets now, not `index.css`.** `bun run generate:themes` writes `src/theme/generated/builtin-themes.css` (tracked, imported by `index.css`) and the schema; `builtin-themes.test.ts` fails while either is stale. Edit a preset, regenerate, and the CSS diff is the review.
- **Pug must stay pixel-identical.** `src/theme/__fixtures__/` holds Pug's pinned palette: what `index.css`, `event-colors.ts`, `name-chip.tsx` and `retention-cohort.tsx` produced before the engine existed, retuned once, on 2026-11-04. Never regenerate them. `PUG_CANVAS` (`theme/fit.ts`) and the light and dark `FLOORS` move with the canvas in that same commit, or Pug's own event colours get fitted as a stranger's. A deliberate retune changes the preset and the golden expectation in the same commit, and says so. `pug-modes.json` freezes what Pug High Contrast and Pug Colourblind compiled to as themes of their own, re-frozen with the 2026-11-04 retune. High contrast matches it exactly, data included. Colourblind keeps its data colours, and takes computed status colours in `positive`, `negative`, `caution`, `success` and `warning`, because V14 fails today's.
- **Contrast is WCAG 2** (`src/lib/color/contrast.ts`), not APCA: `apca-w3`'s licence restricts use. Standard floors are Pug's own ratio less 10%, capped at 7:1 (4.5:1 for name chips), pinned as `FLOORS` in `validate.ts` (`measureFloors` regenerates them), except text on a filled control, a flat 4.5:1. High contrast validates at the spec's APCA levels in WCAG terms (12:1 body, 7:1 secondary, 4.5:1 faint, 7:1 on fills, 3:1 for lines) and never below a standard floor; the registry solves its inks to the higher of 115% of Pug's ratio and 13 / 8 / 4.8, headroom over those floors, so it reads visibly stronger. V14 holds colourblind-safe to a measured line: good and bad text, warning against either, and failure and success events, stay 0.05 apart in OKLab under the worst of protan, deutan and tritan. The sweep holds 0.072, 0.051 and 0.143, and Pug's standard dark measures 0.005. Installs, fetches and the theme kit check every mode. A catalog read checks standard variants only, since all four cost 1.3 ms a variant and a list holds many. A **surface**, anything text is drawn on (`SURFACES` in `tokens.ts`), must be opaque: contrast treats grounds as solid, so the parser refuses a see-through one. Measuring with APCA offline while tuning Pug is still right; the Dark Mode Contrast lessons below are about that.
- **Metadata has its own field.** `metadata` holds `author`, `description`, `created` (a `YYYY-MM-DD` day) and `release` (`MAJOR.MINOR.PATCH`). A problem inside it is a V12 warning and the value is dropped, never an error, because nothing in it draws. A top-level `author` or `description` from an older file is still read, silently, and `metadata` wins. `name` stays at the top level: every v1 build requires it there. The parsed family stays flat (`author`, `description`, `created`, `release` beside `name`), so a file without the new keys hashes as it always did. Show `created` with `formatCreated`, never through `Date`, which reads a bare day as midnight UTC.
- **The official theme repository is `themes.pug.sh`, a public R2 bucket on that custom domain.** It is published from a separate themes repository with `bun run deploy`. Spec: `docs/superpowers/specs/2026-10-15-official-theme-repository-design.md` (local), corrected on 2026-10-30.
  - One file per release, `themes/<slug>/<x.y.z>.json`, never edited once published. The bucket serves each release at `/<slug>/<x.y.z>/theme.json`, the newest of each major line at `/<slug>/<major>/theme.json`, the highest at `/<slug>/theme.json`, and the catalog at `/list.json`.
  - CORS is the bucket's own policy, and R2 only sends the header to a request with an `Origin`, so check it with `curl -H 'Origin: https://app.pug.sh'`.
  - A reference to it is still the file's URL, so the backend and older builds need nothing. `theme/repository.ts` reads one as a slug and a track (latest, a major line, or one release).
  - Its checks run this build's own checker: `bun run build:theme-kit <dir>` bundles `src/theme/kit.ts` for Bun. Build it only from a deployed commit, in a clean tree: the script refuses untracked files. A change to the format reaches the published schema only when that repository rebuilds its kit and deploys. `kit.test.ts` runs without a DOM, so `window` or `document` at import fails there first. A storage read at import doesn't: `src/test/setup.ts` installs storage for every test file, and Bun has none.
- **The app names no theme.** Every theme list draws whatever the default repository's `list.json` holds, after the built-ins and installed themes, so publishing a theme needs no change here. Production's default is `themes.pug.sh`; a deployment can name another or have none (see Air gap), and with none the pickers fetch nothing and show no failure. That also means a new release reaches production with no app PR or CI in between, so a path only a second release takes has to be covered by a test with a made-up list. `themeCatalogAtom` fetches it when a picker mounts, keeps it in memory, caps it at 512 KB and leaves out a bad entry, and the latest read wins. `theme-gallery.test.tsx` guards this with themes no code has heard of. The list holds every theme in every mode; a theme's own buttons offer only the modes it has. Updates come from the catalog, not the tiles, so they stay when no tile can be drawn.
- **Following an official theme.** The Updates buttons (`settings/theme-updates.tsx`) choose Latest, Follow N.x or Only one release, and a new pick starts on the newest major line. A member's own light and dark choices can hold a URL too, and are kept fresh like a project's (`activeThemeUrlsAtom`).
  - The current choice keeps its track. Opening a theme writes nothing, and a button whose destination already holds the theme is disabled with a label saying so ("In use", "Your theme", "Project default"), so a second click can't reset its track. For admins, the saved default's mode and Updates sit in Appearance's Project default section, under In use (`appearance/default-theme-controls.tsx`), and edit it in place; that's where its "is out" notice shows.
  - `list.json` embeds only each theme's latest file, so the Project default's and This project's Updates read any track that stops short of it first. A release's own modes decide what's offered: going by the latest let a light-only release save with no pin, and dark members got Pug with nothing to say why. A new pick needs no read, since it starts on the newest major line, which is always the file the catalog carries.
  - Key a tile by slug, never its id. That id is a URL that changes with the track, so a key on it replaces the focused button.
  - A pick saves before its file arrives, so a file that never does leaves Pug painting under a pressed tile. The strip at the top says so, and so does the panel under the button that was clicked, each with Try again. The same line with a cached copy says nothing about Pug, because that copy still paints.
- **One list, on Appearance, and every click shows.** `ThemeGallery` (`settings/theme-gallery.tsx`) draws `gallery-themes.ts`'s model and owns only view state; the open theme's buttons and the note under them are the host's (`ThemeActions`). The rule: a theme's main button changes what's on screen, and whatever a click can't show is said in the panel where it was made, not in a strip scrolled out of view.
  - Appearance has no target picker; it was one, a row of chips at the top, and it was the bug: a theme applied to Your theme in a project with a default, or to In dark from light mode, saved and changed nothing. `appearance/apply.ts` decides where each button goes. The main one goes to the project (a per-browser override) whenever the project holds a theme, its default or an override, loaded or not, since that's the layer that paints; otherwise to your theme, both modes, or the mode on screen once split. The other buttons go where the screen can't show: "Make it my theme" from a project with its own, "Use for light/dark" for the other mode, "Only in this project" when the project has none. Each says where it went once it holds the theme (`unseenHint`).
  - Buttons are keyed by destination, not label. The one clicked keeps its element and the focus as its label turns to "In use", including "Only in this project", which moves to the front once the project holds the theme.
  - `selection` stays `{ light, dark }`: one choice writes the same id to both, and the split shows when they differ. "Use one theme for both" keeps the one on screen.
  - An admin sets the project default here and nowhere else: a theme's last button, "Set as project default", never the main one and never on an installed theme, which lives in one browser; and a checked link's second button, which says whose browsers will load the file. Each saves at once, with no Save step, and while a save runs every control that writes the default is disabled, the Project default section's included. Your own pick for the project paints over the default, so the panel or the link where the save was made says so and offers Show the default. While the In use strip holds the default (no override), an admin's strip drops its own Mode and Updates: they write an override, a personal copy of the default, which would put a second row for one theme right above the section's.
  - The panel sits straight after its tile in the DOM, in a `grid-flow-row-dense` grid. That lands it under the tile's row at any column count and keeps it next in tab order.
  - Held buttons are `focusableWhenDisabled`: a plain disabled button drops focus the moment a theme is applied.
  - This project's Updates can wait up to 10 s on a file, so a read lands only if it's still the latest and the override hasn't moved since it began. A later write from the list or the strip wins, and `ProjectStrip` reads the override fresh from the store for that, since its closure holds the value from the click.
  - `compiledTheme` compiles under the entry's real id and `builtin`. `compileOnce` memoizes per family, polarity and mode, and keeps the first id it's given, and what paints reads it.
  - A panel shows every version a theme holds: Light and Dark, each in Standard, High contrast, Colourblind and Both, and a hand-tuned one says "tuned". Tiles and the In use card draw the member's own mode, so changing Contrast repaints them.
  - `ThemePreview` is SVG attributes because happy-dom drops `oklch()` from inline styles. `ThemeLargePreview` puts every token on its root and uses plain token classes, which works because the mapping is `@theme inline`.
- **Event colours** live in `theme/data-palette.ts` as 20 groups with anchors; outcome crossovers sit in `failure`/`success`, so one anchor remaps every red/green pair. `lib/event-colors.ts` is only the lookup. A theme's own breakdown (categorical) colours are used exactly; left out, Pug's are fitted to the canvas. `adapt` fits event colours only, through `theme/fit.ts`, which reproduces Pug's series palette exactly on Pug's canvas and moves with any other.
- **Runtime:** `themeModeAtom` (`pug:theme`, values unchanged), `themeSelectionAtom` (one reference per mode: a built-in id, an installed id, or an `https` URL without a pin), `themeContrastAtom` (`pug:theme-contrast`: Standard, High or Match system), `themeVisionAtom` (`pug:theme-vision`), `accessModeAtom` (those two, with the OS resolved), `installedThemesAtom` (at most 20, stored as original text and re-parsed on load). `chooseActive` takes the mode. Pug applies through `data-theme` (`paintKey`, one value per mode) and the generated CSS; installed and fetched themes as inline variables on `<html>` (`theme/apply.ts`). `migrateThemeStorage` runs before any store exists, because `getOnInit` reads storage as each is created. It writes the settings before it rewrites the selection: a full quota refuses a new key while still taking a shorter value for an old one, and the selection going first would lose the only record of someone's High. `index.html` paints from `pug:theme-paint` before React. Keep it in step with `theme/paint-cache.ts`; `paint-script.test.ts` runs the real script.
- **Project defaults and per-project overrides.**
  - A *theme reference* names a theme as one string: a built-in id, an installed id (one browser only) or an `https` URL of a format-v1 file. It can end in `#light` or `#dark`, which pins the mode (`theme/reference.ts`). `pug-high-contrast` and `pug-colourblind` read as Pug wherever a reference is parsed, because a project's stored default can still name one.
  - A project's default is `Project.default_theme`. It's admin-only through `UpdateMeta`, and the backend's CEL rules on `UpdateMetaRequest.default_theme` decide what may be stored: lowercase https, a plain DNS host, no IPs, no localhost, no installed ids.
  - A member overrides it per project, in this browser (`pug:theme-project-overrides`).
  - Precedence: the override, then the project's default, then the member's own light/dark choice (`themeSelectionAtom`), then Pug. A reference that can't be used yet is skipped (`theme/choice.ts`).
  - A pin beats the mode, so `resolvedThemeAtom` follows it.
- **Members' browsers fetch theme files by URL. The backend never does** (`theme/remote.ts`).
  - The request has no cookies and no referrer, and uses `cache: 'no-cache'` (a 304 when the file is unchanged).
  - The body is abandoned past 64 KB, and the content type is ignored (raw GitHub sends `text/plain`).
  - A host that stalls, before answering or partway through the body, is given up on after 10 s (`FETCH_TIMEOUT_MS`) and reported as slow, not as CORS. Refreshes of one URL share a fetch, so without the deadline a hung one left the panel saying it was checking the file for the whole session.
  - Only versions that validate are kept, in `pug:theme-remote`: 10 files, the least recently fetched dropped first. A broken push or a dead host keeps the last good copy.
  - That cache keeps its copy in memory even when storage refuses the write.
- **First paint is per project.**
  - `pug:theme-paint` v3 holds one entry per project with a theme of its own, an override or a default (the 10 most recent; `last` names the one `/` paints), and the member's own. Each has a paint per mode and contrast level, all in the member's colour vision. A project on the member's own gets no entry, so it follows their choice when they change it from another project.
  - `index.html` reads the project from the path; on `/` it paints `last`, since `/` redirects there, and any other page without a project gets the member's own. It picks the contrast level the way it picks the mode, from the cached setting or `prefers-contrast: more`.
  - React leaves that paint alone until the workspace has picked its project: `ThemeApplier` waits on `workspaceSettledAtom`, or the member's own theme would flash in between. `theme-applier.test.tsx` runs the real script into App.
  - A v2 cache reads as standard colour vision, and a v1 cache as the member's own. A v2 cache's project paints aren't carried into v3, so a project with a theme of its own paints the member's for one load after the upgrade.
- **Anything that caches colours keys on `themeRevisionAtom`**, never `resolvedThemeAtom`: two dark themes share a polarity. `resolvedThemeAtom` is for code that genuinely branches on light vs dark (checkout, the share-card plate, the sign-in wall, which draws Pug's own palette for the mode, `pugDataPalette`, never the active theme's).
- **Sign-in pages stay Pug, in the member's contrast**: the generated `.auth-surface` blocks reset every token. `data-contrast` on `<html>` selects Pug High Contrast's, on its own attribute because `data-theme` is absent under an installed theme, and `pugDataPalette` takes the contrast too.
- **Known issues kept for identity**, each to be fixed as its own reviewed visual change: the light fit clips 27 palette colours per channel (no `fitChroma`), and the retention ramp is the same in both modes, so low cells glow on dark.

### Dark Mode Contrast

Color tokens live in the Pug preset (`src/theme/presets/pug.ts`, a light and a dark variant), generated into CSS (see Themes). Light is the reference mode and is considered finished; dark is solved *against* it. Since the 2026-11-04 restyle light's neutrals are fixed hexes, a faint violet-blue between hue 264 and 286, and body ink is softened from them. Light's page is `#f6f6f7` on a `#efeff0` sidebar. Dark's surfaces and secondary text are plain greys (page `#101011` on a `#080809` sidebar, secondary text `#a0a0a0`); its body ink keeps the faint tint. The ladder numbers below describe the hue-265 palette that preceded it, kept for the reasoning; re-measure before retuning against them.

**Compare the modes with APCA, never with WCAG.** This is the single most expensive lesson in this file. WCAG is polarity-blind: for five passes both modes measured an identical 9:1 body contrast while dark kept being reported as washed out, because at that same ratio every dark ink tier sat **22 to 32 Lc below** its light twin. Matching WCAG across modes structurally under-delivers dark. **But APCA parity is the ceiling, not the target.** Solved for it, dark read as *hot*: halation is a physical effect of emitted light that no contrast model captures, and it only happens in the reverse polarity. The shipped ladder sits two notches below parity, at roughly `78`, `70`, `63`, `51` and `35` Lc from hero numerals down to hint text. Anchor any retune against those two poles rather than a ratio: the original washed-out body measured 62, full parity with light is 83, and the comfortable landing was 70. Note dark's WCAG numbers still look high (body ~10.8:1); that is normal for this polarity and not a reason to walk it down.

- **There is no display ink tier.** `--display-foreground` was removed on 2026-07-27 and every consumer now uses body ink: **size alone carries display type**. The token had been introduced to hold large text *below* body ink so 36px figures wouldn't out-weigh their labels, which made the most important number on an analytics dashboard its softest type; briefly inverting it to sit *above* body ink worked but was one tier more than the system needed. If you reintroduce a display tier, note that its highest-traffic consumer is invisible to a grep of the markup: it reached every dashboard KPI number indirectly through `accentTextClass`/`toneTextClass` in `dashboards/accent-palette.ts`.
- **Saturation reads as heat, independently of brightness.** Cooling dark meant pulling *chroma* out of the accents (`--primary`, `--link`, the semantic text tier, the series band) as well as lightness out of the ink. A vivid hue on a dark ground is felt as glare at a lightness that measures identically to a muted one.
- **Ground depth is not the contrast lever; ink is.** APCA's black clamp floors the background's contribution below a Y of about 0.022, so once the canvas is genuinely dark, taking it deeper changes required ink lightness by <0.005 L. Deepen the ground for *material* (it gives colour room), never as a fix for text that reads weak.
- `--primary` (`#0062ff`) and `--destructive` (`#dc2626`) are the same fill in both modes, deep enough that **white button text clears AA** (5.0 and 4.8). These are **fills**. Don't lift them to fix colored *text* (see the decoupling rule below).
- **Chip ink (`--accent-foreground`/`--secondary-foreground`) must stay softer than `--foreground`.** Solving it for a flat target ratio pushes it *past* body ink, because the chip grounds are lighter than the canvas; cap it below body instead of solving it independently (validation rule V6; `capToBody` in the registry). `--sidebar-accent-foreground` is the deliberate exception: the active nav item sits *above* body ink in dark.
- **The surface ladder mirrors light's proportions, including the sidebar.** Dark steps sidebar `#080809` (L 0.135), canvas `#101011` (0.173), card `#1d1d1d` (0.231), popover and chips `#242424` (0.260), hover `#2e2e2e` (0.301): the contrast steps the restyle's first cut took off a deeper `#0d0e10` canvas, which is why each step is smaller. Before the restyle canvas and card shared one tone (0.215), an experiment in a flat plane; the elevated ladder before that put the canvas at `0.175`, a `0.017` L step above the sidebar, the same as light's. Pulling that step wider is what made attention land on the sidebar in dark and not in light. Two floors: `--accent` must stay above `--popover` (menu-item hovers render on popovers), and `--sidebar-accent` (the canvas tone in both modes: a piece of the page panel on the sidebar's shell) must stay below `--card`, so the active nav pill can never outshine content on the canvas. The active nav item is marked by its **ink** (`--sidebar-accent-foreground` above body ink) and a hairline ring, not by a brighter fill.
- **A filled button and colored body text pull lightness in opposite directions**: the fill wants to stay dark (white text on it), colored text wants to be light (to read on the dark canvas); no single token satisfies both at AA. So **colored text is decoupled from the fill:** `--link` (`#2182ff` dark; in light it equals `--primary`, `#0062ff`) is the blue used *as text* (links, primary-tinted icons) via the `text-link` utility, while `--primary` stays the **fill** (`bg-primary`). Do **not** point links at `text-primary` or lighten `--primary` to fix them.
- **Semantic text (`--positive`/`--caution`/`--negative`) is held at low chroma in dark (`0.1` vs the fills' `0.15` to `0.22`).** Against a near-grayscale UI a saturated hue shouts on *colour* alone, at any lightness: a KPI row of five red delta pills was the loudest thing on the page while measuring as ordinary secondary text. Lightness sets the rung; chroma sets the volume. Tune the volume with chroma.
- Still deferred, **deliberate, not a bug:** `text-destructive` *text* on the dark canvas is sub-AA (the same fill-vs-text conflict). Use `--negative`; that is what it is for. Don't lighten `--destructive` itself.
- `--faint` is a decorative tier and sits below AA on its brightest ground in **both** modes (light ~3.0:1 on a card, dark ~3.1:1 on a popover). That is the established treatment, not a regression, but it is the tier that breaks first, so re-check it against `--popover` whenever the ladder moves. Everything above it clears AA on every ground it lands on; the tightest real floor is muted text on a light chip at 4.5.

In dark, `--border` is translucent white (`oklch(1 0 0 / 0.055)`) so one token works on canvas, card and popover (light's is a solid `#e5e5ea`); call sites dim it further with `border-border/30..70`. `--input` cannot be translucent: every form control styles itself `dark:bg-input/30` (some `/50`, `/80`), and Tailwind's `/NN` modifier *multiplies* alpha, so the fill disappears; it stays opaque.

**Elevation has to be painted, not implied.** Shadows are invisible on a dark ground, so a surface that wants to read as an object needs `bg-card`. The overview tiles were `bg-background` with a border. In light that is nearly indistinguishable from `bg-card`, but in dark it meant the entire page was one flat field with outlines drawn on it. Prefer `bg-card` for anything that is conceptually a tile. Since 2026-11-04 tiles no longer do this: every tile is `bg-background` with a hairline border (`border-border`, `dark:border-foreground/15`, since the translucent dark `--border` vanishes on the canvas), so a tile reads by its outline, not a fill step, and `--chart-background` (the hover dot's halo) follows the canvas.

### Insights Aggregations

Trends event rows support per-event aggregation selection:

- `Total events`
- `Unique users`
- `Avg per user`
- `Sum`
- `Average`
- `Min`
- `Max`

Rules:

- Aggregation is event-row scoped, not global.
- `Sum` / `Average` / `Min` / `Max` require an `aggregationProperty`.
- The aggregation-property picker must only show numeric properties (`INTEGER` / `FLOAT` from schema `valueType`).
- For non-numeric aggregations, clear/ignore `aggregationProperty`.
- Funnel and retention ignore per-event aggregation and should continue using total counts.
- Summary stats should adapt to aggregation type instead of always presenting totals.

### Insights Granularity & Time Range

The backend enforces a max time-range span per granularity (buf.validate CEL constraints on `QueryRequest` in `proto/shared/insights/v1/insights.proto`), e.g. `GRANULARITY_HOUR requires a time range of at most 14 days`. The frontend must keep granularity and time range compatible so these never reach the server.

- Single source of truth: `src/lib/granularity.ts` (mirrors the proto caps; keep them in sync). The cap map is total over `Granularity`, so a new enum member without a cap is a compile error.
- Any page with both a time-range picker and a granularity picker must use these helpers; do not re-derive or duplicate the ladder per page:
  - `granularityDisabledReason(granularity, range)`: pass as `OptionChip`'s `isOptionDisabled` so over-cap granularities render disabled with a tooltip.
  - `clampRange(range)` and `clampGranularity(granularity, range)`: call both from the time-range `onChange`: `clampRange` caps a range too wide for *any* granularity to the supported max, then `clampGranularity` keeps a still-valid pick as-is, leaves `UNSPECIFIED` ("Auto") untouched, and bumps a now-disabled pick to the **smallest/finest** granularity that still fits.
  - `autoGranularity(range)`: resolve `UNSPECIFIED` ("Auto") to a concrete value at the consumption point (including before passing a granularity down to dashboard tiles). This is the only place the auto ladder lives. Note: `autoGranularity` (coarser-biased default) and `clampGranularity` (finest-that-still-fits) deliberately use **different** ladders; they can return different granularities for the same range.
- Behavior must be identical across Insights, Overview, and Dashboard (the three current consumers): same disabled options, same clamp-to-finest-valid on range change, same `autoGranularity` resolution of "Auto".

### Stored dashboard answers

Boards and public links ask the server for stored answers with `max_age`. The Overview and the Insights page send none and stay live. The Overview draws with `DashboardInsightContent` too, so the component asks for stored answers only when a board passes it `refreshes`.

- A tile asks with 24 hours first. An old answer shows at once, marked "Updated 3h ago", while the tile asks again with the age its granularity allows; if that fails, the old answer stays up, still marked, unless it fails with not found, which a public link reads as no longer shared. A public link's answer fails tile by tile inside one response, so it keeps old answers tile by tile too (`keepAnswered`), only for a tile still asking the same question in the same zone.
- `OLD_AFTER_MS` in `stored-answers.ts` copies the backend's `tilecache.OldAfter`: keep the two in step. Its midnight rule is wider than the server's: any window running to now is old from the project's midnight, while the server runs only a board's own ranges again then, so another window's answer stays marked until its age runs out.
- A stored answer holds nothing after it was made, so its chart is filled only that far (`answeredRange`): filled to the request's end, the hours since read as zeros.
- The board shows the time of its oldest answer, comparisons included, beside Refresh. Tiles report to an atom the page creates, so an answer re-renders that line and not the board. Refresh sends `max_age` 0 and moves a rolling window to now; a custom range stays put. A Refresh that fails runs again from the tile's Retry.
- A board's own range stays out of the URL. Written as times, a reload the next day would ask for yesterday's window, which no stored answer matches.

### Billing

Plan, free allowance, billed usage and checkout. **Dodo Payments** is the provider, and the dashboard never sees it except as URLs the server mints: `CreatePortalSession` returns a link and nothing else, `CreateCheckoutSession` a link plus the `session_id` that `ConfirmCheckout` is later handed. There is no product id on the wire, no rate, and no plan catalog in this repo: `ListPlans` serves it, because mirroring it here would put a second authority on what a plan includes. Billing is **by usage**: the plan on sale is pug's quantities only (a monthly free allowance and tier bounds), while every rate lives on the Dodo product, and an hourly backend pass states each subscriber's per-tier counts to that product's meters, then reads the product's rates back so the server can price them. There is no trial.

- **The checkout SDK is `dodopayments-checkout`** (Dodo's web SDK: there is no React one; `@dodopayments/react` is not published). Imported *dynamically*, from `settings/billing/checkout.ts` only, and given its own rollup chunk (`vendor-checkout` in `vite.config.ts`); in `vendor-misc` it lands in a chunk the entry already imports and every visitor pays for it on first paint. The overlay's `mode` is read off the returned URL's hostname (`test.` prefix), never a build flag: the SDK validates the iframe's postMessage origin against it, so a mode disagreeing with the session silently swallows every checkout event.
- **No rate reaches the dashboard.** `price_cents`/`currency` (on `Plan` and `PlanOption`) and `trial_ends_at` are reserved on the wire, and `BILLING_STATUS_TRIALING` is never sent. A plan row carries quantities only (its free allowance, or "Terms agreed with us" for a deal, whose numbers the server leaves absent) and, for an org with no subscription, the Plans section says the rates are shown at checkout. Real rates would be a backend change, not a copy here: the meter pass already reads them off each product (`VerifyMetering`, calling Dodo's `Products.Get`) and stores them, but only amounts priced with them leave the server (the bill so far, below), so a plan's rates would arrive as a new field on `ListPlans`. Don't link pug.sh/pricing for them until it lists any.
- **The bill so far is the server's figure, in US cents before tax.** `GetBillingStatus` prices the stated tiers at the subscription's own rates: `amount_cents` on each tier, `fixed_fee_cents`, and their sum, `current_period_amount_cents`. The Billed usage section shows the sum above the table (`so far` until the period ends), an Amount column, and the fee and total in the footer. All three are absent together when the server holds no rates for the subscription (not read yet, a rate it cannot parse, a product whose list price is not its charge, such as a discount, a tax-inclusive price or another currency, or a period split by another plan than the org's current one, a deal's base plan), and the section then keeps to counts: never `$0.00`. It is a running figure like the counts, and the invoice can differ by a cent a tier, since the provider rounds each tier itself and adds tax. The currency is not on the wire: pug sells in USD only and the server prices nothing else, so `formatCents` formats USD.
- **Absences are never zero.** An absent `included_events` is NO allowance (billing off, or a subscription on a plan the catalog no longer knows), so the page says nothing, never "0 free events". `counted` false means the meter has not summed this period, so `used_events` is a placeholder; either missing means there is nothing to draw, which is why `usageFor` returns null rather than substituting a zero for the half it does have. An absent `up_to_events` is the unbounded last tier (rendered `N+`), an empty `tier_usage` is "not reported yet" rather than a table of zeros, read off what the server sent, not the rows drawn (the server also sends it empty for a period split by a plan the catalog lost, which the backend's catalog rule makes unreachable, so the copy speaks to the first hour of a period), and an absent `grace_period_ends_at` is no grace window (a hold, or none configured). Rendering any of them as 0 states a billing figure the server never claimed.
- **The free allowance warns only an org with no subscription.** `allowanceApplies` (`BillingStatus.FREE`) gates the sidebar meter, the caution/over banner (`USAGE_WARN_RATIO`) and the page's bar. A subscriber's events past the allowance are billed by tier, so "over" would flag every subscriber past it, which is the plan working as sold; they get the billed-usage table instead. Keyed positively on `FREE`, so a status this build cannot place warns nobody. The past-due banner is outside this gate: PAST_DUE is only ever a subscriber's, so it never competes with the allowance warning.
- **A live subscriber's plan list is read-only, whatever `manageable` says.** The server offers every plan on sale, and a staged deal, to an org that already holds one, so `readOnly` (`hasLiveSubscription`: ACTIVE or PAST_DUE) is all that stops a second checkout: one `ConfirmCheckout` refuses only after the card is charged. `manageable` reads false on a failed lookup, so it gates only the portal button, never the list.
- **The return from checkout confirms against the provider; the poll is the fallback.** `confirmCheckoutAtom` calls `ConfirmCheckout` with the `session_id` `createCheckoutSession` returned, carried across the provider's full-page redirect in `sessionStorage` beside the pre-checkout plan signature and the org that started it (`markCheckoutPending`). The org is stamped because a second tab can move the session's org while this one is at the provider: confirming would then send the new org's id with the old org's session (refused, and reported to someone who paid as a payment needing support) and the poll would read the new org's plan against the old org's baseline as the purchase landing. A mismatched record is put back rather than confirmed, so returning to the org that started it still confirms. Ask first, poll second: `pollBillingAfterCheckoutAtom` only watches *our* state, which nothing but a webhook changes, so on its own it can never terminate on a deployment whose webhook URL is unreachable (local dev, self-hosted): it burns ~17.5s and tells a paying customer their payment is "still confirming". `confirmed: false` is "not settled yet", never a failure. **`ConfirmCheckout` is idempotent, and the dashboard relies on it**: it returns the PROVIDER's state (`event.Status.Live()`), not whether its own write landed, and `ApplyBillingSubscription` upserts on `(provider, provider_sub_id)`, so a repeat carries the same id, takes the UPDATE branch and never reaches the one-live-per-org index. `ErrTwoLiveSubscriptions` needs a *different* subscription id, so a duplicate confirm cannot raise it. Pinned backend-side by `TestConfirmCheckoutConfirmsWhenTheWebhookLandedFirst`, which confirms after a webhook has already applied the same subscription and asserts one stored row. The two terminal refusals, `PermissionDenied` (a session id for another org) and `FailedPrecondition` (paid, unplaceable), are rethrown so the page toasts something true instead of promising an update that will never come; everything else falls through to the poll, since the webhook is still coming.
- **Buttons come from the server's own booleans, never re-derived.** `purchasable` (on the status, gating the Plans section; and per plan on `ListPlans`, gating each row's button) and `manageable` are each read from the same helper the corresponding RPC refuses on: a button that cannot work is worse than no button. `manageable` is specifically NOT implied by `subscription_status`: a cancelled org reports UNSPECIFIED and still has invoices to fetch and a card to re-add.
- **`current_period_end` is the money's period; `period_start`/`period_end` are the usage period's.** The usage period runs from the org's billing anniversary and is what `GetUsage`, the sidebar meter and the allowance banner count; the provider bills on its own cycle from the checkout day, and `tier_usage` covers that one, over which a subscriber's allowance is spent, so the "Free allowance resets" line is for an org with no subscription only. They do not coincide, so never subtract the allowance from `used_events` and call the rest billable; that mixes two windows. So the usage section counts a live subscriber's billing period, the days billed usage covers: the page asks `GetUsage` for `billingWindow`'s daily rows itself and sums them (`windowEvents`, which fails the count on a dropped row or a response at the row cap rather than understate it), while anyone else's figure is `used_events`. After a change of subscription the meter skips the days the previous one counted, and this count still includes them, as the Usage tab's does. The page dates both: the usage section names its window in UTC days (`formatPeriod`, shared with the Usage tab) and billed usage names its billing period by the day it ends (`current_period_end`, local time), so a subscriber reads a window of Dec 8 to Jan 7 above `ending Jan 8`: the renewal day starts the next window. That end is not always a renewal: the provider renews about an hour late and holds a renewal nobody paid, so a past end reads "ended", and a past-due one "ends" rather than "Renews".
- **Tier rows keep the server's numbering** (`tierRows`, `settings/billing/tier-rows.ts`). Tiers arrive in the order of the tier meters' keys (`t1` to `tN`), so Tier k is always the provider's `tk` meter, the line to reconcile an invoice against; a tier the org's allowance covers (`from_events` reaching `up_to_events`, holding nothing) has its row dropped, and the rest keep their numbers. A covered tier that holds events anyway (the billing pass keeps the larger count when an allowance is raised mid-period, and carry can arrive from a period split under a lower one) stays, under its own bounds (the previous tier's upper one, or 0), since `from_events` would print the range backwards. A bound is compacted only where that is exact (a tier from 100K to 2M, but from 1,234,567 to 2M): the catalog's bounds are round, an allowance override (a deal's, or a comp that rode onto the plan) need not be. `tier_usage` is a running count of what was last stated, not an invoice: the provider bills each tier the most it was told by the period's end, the last statement may not be acknowledged yet, and each count includes the previous period's late-counted carry. The section shows whenever tiers arrive, so a status this build cannot place never hides a billed count.
- **`past_due` keeps the plan.** The server does not degrade a paying customer's product over an expired card, so the UI says the payment failed *and* that nothing about the plan or the free allowance has changed. Both the banner and the page give it the negative tone, not the caution amber: "your payment failed" in the amber of a soft warning understates the only thing here that needs acting on. Inside Dodo's grace period both surfaces ask for the card "by" `grace_period_ends_at`, through `graceDeadline`, which drops a date already passed: the server can keep serving one after it has passed, until it sees whether the provider held or cancelled. A dismissed banner comes back when its grace window changes: a new one opens, or it ends in a hold (`usageBannerKey`).
- **Nothing is enforced anywhere in this system.** The free allowance drives a banner and never a rejected event, so every past-allowance surface has to say "nothing is being dropped" or it reads as an outage the customer is already having.
- **`formatEvents` is pinned to `en-US`**, like the dates beside it: the browser locale renders `1,20,000 / 5,00,000` on a machine defaulting to en-IN.
- Surfaces: `settings/billing` (the page, with `billed-usage.tsx` for a subscriber's tiers and bill so far), `components/billing/usage-meter.tsx` (sidebar footer), `components/billing/usage-banner.tsx` (above the header, beside `DemoBanner`), `settings-layout.tsx`, which reads it only to decide whether the Billing tab exists, and the Usage tab, where one range picker drives the headline, chart and project table, so the headline is always the sum of the rows on screen and never `used_events`. It defaults to the org's current period: for a subscriber the money's period while it has a day left, `[day(current_period_start), day(current_period_end))` in UTC (the days the billing meter counts less any a previous subscription already counted), and never the usage period, which matches neither their bill nor their allowance; for anyone else the usage period; otherwise the last 30 days. Either period is drawn whole with the days not yet reached empty (their tooltip shows no value, not a zero). That tab waits up to 3s for billing before its first request, or a cold load draws 30 days and then swaps. All five go through `useBilling`, so mounting them in one commit is still one billing request. `useBilling` asks again, unforced, on a return to the tab, so one request serves every surface and none goes out within the two-minute cache (`MAX_AGE_MS`): billing needn't be current to the minute. The portal is the exception, since the plan changes there: opening it expires the cache (`expireBillingAtom`), so the return asks again. It listens for `visibilitychange`, not `focus`, which fires on every click into the page from DevTools. The atom fetches `GetBillingStatus` and `GetUsage` together and passes a one-day range to the latter, since `range` bounds the daily series only while `used_events` always covers the period. A subscriber's billing-period count is the Billing page's own request, not the atom's: only that page draws it, and in the atom every page load would pay for it and the status, past-due banner included, would wait on it.
- The read is on the viewer floor (`can('read','billing')`) and `create` is admin-only: it is what starts a checkout and opens the portal. The tab hides on a deployment with billing off, but never while it is the tab being viewed, or a fresh load of `/settings/billing` draws its bar with nothing highlighted.

### Affiliate referral

Sign-up and checkout send the affiliate referral this browser arrived with (`affiliateReferral`, `lib/affiliate.ts`) on `CompleteMagicLink`, `CompleteOIDCSignIn` and `CreateCheckoutSession`. The backend decides whether an org keeps it (its `docs/architecture/affiliates.md` has the program), so the dashboard sends it whenever it has one.

- **Another site sets the cookie.** Endorsely's script on pug.sh writes `endorsely_referral` with `Domain=pug.sh`. The dashboard loads no Endorsely script, so an affiliate's link must point at pug.sh, and a self-hosted build sends nothing.
- **A bad cookie is dropped, not sent.** The field caps at 64 characters and the transport validates every request, so a longer value would fail the sign-in rather than go unattributed. The helper sends only the backend's shape (`^[A-Za-z0-9_-]{1,64}$`), read as the script reads it: the first cookie of the name, `null` as none.
- **No referral is `undefined`, not `''`**, which explicit presence would send as a set field.

### Form Validation

Forms use Zod schemas (via `zodResolver` from `@hookform/resolvers/zod`) for client-side validation. Define constraints in the Zod schema (required fields, string lengths, formats) so errors surface immediately in the UI before any RPC call. The protovalidate interceptor still runs as a safety net but is not the primary validation layer for forms.

- **An address is checked with `EMAIL_PATTERN` (`lib/email.ts`), never zod's `.email()`.** The backend's `string.email` is the HTML standard's rule, and zod's own refuses addresses it takes (`bo&co@acme.com`) and passes some it refuses (`bo@acme-.com`). The pattern adds one rule, a dot after the @, so `you@gmail` stays a typo the form catches. A `type="email"` field gets the standard's rule from the browser too, but only when its form submits: Forgot? and a saved row send without submitting, and the invite field has no form, so there the pattern is the only check. `email.test.ts` checks it against the generated rules case by case.

### Dogfooding (`src/analytics/`)

The dashboard reports its own usage into Pug through `@pug-sh/browser`, the same public-key ingest path customers use. Off unless `VITE_PUG_PROJECT_ID` + `VITE_PUG_PUBLIC_KEY` are both set, so dev sends nothing by default. `initAnalytics()` runs at module scope in `main.tsx` (not an effect: StrictMode would double-fire the first `page_view`). `pug.sh` (repo `../pug-site`) is instrumented the same way and **must stay on the same project + public key**: `crossSubdomainTracking` shares identity through a cookie keyed by project ID, so a mismatch splits every visitor into two profiles and the signup funnel stops resolving.

The SDK is installed from **npm** (`^0.1.0`). It was previously pinned to the repo's `dist` branch, which existed because the SDK carried unreleased work and bun never runs `prepare` on a git install; 0.1.0 is the release that made that unnecessary. **The version has to match pug.sh's, the same way the project ID does:** the stored identity envelope changed shape after 0.0.4, and builds on either side of that boundary can't read each other's, so a visitor crossing between them thrashes their anonymous ID on the shared `.pug.sh` cookie. Move both repos together.

Three invariants worth knowing before you touch this:

- **`data-pug-no-capture` on `<main>` (App.tsx) is load-bearing; don't remove it.** Click and dead-click autocapture send the clicked element's `innerText`, and everything under `<main>` is *customer* data (their end-users' emails and distinct IDs, their property values). The marker resolves via `closest()`, so one boundary covers every page mounted there, present and future. **A data surface rendered outside `<main>` needs its own marker**: `shared-dashboard.tsx` does, since it renders standalone. Structural fields (`tag`/`id`/`class`/coords) are still sent, so keep PII out of `id`/`class` too.
- **`sanitizeUrl` (`analytics/sanitize-url.ts`) drops the whole query string**, not a denylist. `ef`/`pf` carry property-filter *values*, `/magic-link` carries a live token, and forgetting to add a new param to a denylist fails silently and permanently. Path IDs are masked (`:profileId`, `:sessionId`, `:dashboardId`, `:shareId`, `:connectionId`) because a profileId is another company's end-user and a shareId is a bearer credential. This costs no UTM attribution: the SDK parses `$utm*` from `window.location.search` directly and never routes it through the sanitizer. A page view's `$pageTitle` goes out as `Pug`, what `index.html` ships, because the tab title names the project and its org (see Tab title). All of this reaches the SDK through `beforeSend` (`maskEvent`, covering `$url`, `$referrer`, a `form_submit`'s `action` and the title); the SDK's own `sanitizeUrl` option is gone. Two consequences: the hook must not throw, since a throw now drops the **whole event** rather than blanking one URL, and `''` has to pass through untouched or a referrer-less page view resolves into a fabricated self-referral.
- **`trackingConsent: 'granted'` is stated in `init()` and has to stay.** The SDK defaults to `'cookieless'`: events still flow, but no identifier is written to the device and `identify()` is a no-op, which makes `crossSubdomainTracking` dead config and leaves every signed-in session anonymous. Nothing errors; the funnel just stops resolving.

Answering "what are users clicking" is `trackFeature(featureId, featureName)`, which sends the well-known `feature_used` event, so a single `featureId` breakdown reports it. Manual calls are required, not optional: the `<main>` marker blanks button labels, and icon-only buttons (every hover-revealed row action) autocapture as `tag: svg` with empty text. Put the call on the **atom**, not the button, so every entry point counts. Never pass customer text (dashboard names, key names) as props; the `featureId` already says what happened. Demo sessions deliberately are not `identify()`d (`analytics/identity.tsx`): the demo signs everyone in as the shared `snoop@pug.sh` viewer, so identifying it would fuse every demo visitor into one profile and absorb their anonymous histories.

**Event props carry labels and our own resource IDs: never secrets, never customer PII, never a copied value.** The rule that keeps this honest: an event property is a *category* (`scope: Private`, `insightType: trends`, `context: sdk_snippet:web`), a count, or one of our own object IDs (`apiKeyId`, `dashboardId`), never a key value, a filter value, an end-user email, or free customer text. `useCopyToClipboard`'s `copy(text, context?)` is opt-in by this rule: it tracks a `copied` event **only** when a call site passes a stable `context` label, and the copied `text` is never sent (it's frequently a credential). Secret-copy sites (the once-shown private key) pass **no** context, so they stay silent; the minting event (`api_key_created`, `scope: Private`) is the signal, not the copy.

Current manual events beyond `feature_used`: `signin` (`method`), `signout`, `api_key_created`/`api_key_revoked`, `insight_queried` (shape only: type + counts, no filter values; fired inside the debounced query fn, one per settled query), `dashboard_viewed` (`dashboardId`, deduped by ref), `copied` (`context` label), `theme_selected` (`theme`: a built-in id, an official theme's slug, or `custom`; `track` for an official theme: `latest`, `major` or `exact`; `mode`: `both` for one choice, the mode it went to once split, or a project override's pin or `both`; `scope`: `personal` or `project`), `project_theme_set` (`kind`: `builtin`/`official`/`url`/`cleared`, `pinned`; an official one adds `theme` and `track`; never the URL), `theme_mode_set` (`contrast`, `vision`, labels only), `theme_installed` (`source`), `changelog_entry_opened` (`slug`, the changelog's own id).

**Identity is the customerId, and the signed-in email is a trait on it; don't swap them.** A profile is keyed by `(project, externalId)` with no rename path (the only merge is anonymous to identified, on the first `identify()`), so an address as the external ID strands the profile whenever someone changes theirs; post-identify it is also the distinct ID on every event and sits in plaintext in the identity cookie shared across `.pug.sh`. As a trait it still identifies the person and stays filterable, but note it does **not** become the profile's label: `resolveIdentity` (`profiles/_identity.ts`) resolves that from a *name* trait only, falling back to the external ID, and renders `email` on the secondary line, so with no name trait in `GetMe`, our own dogfood profiles head with the customerId. The email isn't in the JWT, so `analytics/identity.tsx` owns a `GetMe` and holds the first `identify()` until it lands, gated on `analyticsEnabled`, since a request is the one thing there that isn't already a no-op on an unconfigured build, and matched against the current `customerId`, since a cross-tab sign-in moves the JWT without clearing `meAtom`. The sidebar's account menu (`components/layout/account-menu.tsx`) fetches it too, for every signed-in session, to show the address; it starts from idle like the sync, and opening the menu retries a failed fetch. Its trigger carries its own `data-pug-no-capture`, since it sits outside `<main>`.

### Page translators

Chrome's page translation, and translators like it, replace the text nodes React rendered with `<font>` elements of their own, while React keeps the originals. The next time React inserts before one (a spinner mounting before a button label) or removes one, the DOM call throws `NotFoundError` and the nearest error boundary takes over: `RouteErrorBoundary` replaces a routed page, and the root one in `main.tsx` replaces the whole app for anything outside the router (sign-in, consent, shared dashboards, the sidebar and banners). `tolerateTranslatedText` (`lib/translated-text.ts`), called in `main.tsx` before React mounts, makes `Node.prototype.insertBefore` append when its reference node isn't a child, and `removeChild` skip a node that isn't.

It is page-wide and silent, so it absorbs a browser extension's edits or a stray DOM call of our own as readily as a translator's. The cost is cosmetic, and only where something has rewritten what React rendered: a spinner after its label instead of before, and a removed piece of text left showing, one more copy each time it comes back and is translated again. Tests don't install it, so a stray DOM call of our own still throws there. `translated-text.test.tsx` installs it for itself, and its pass-through case is the only test that would notice the patch breaking ordinary calls, which would break every untranslated page.

Text updates are out of its reach. React writes changed text into the original node, which the translator has already taken off the page, so a string beside other children keeps its first translation; one that is its element's only child is set through `textContent` and does update. Give a changing value its own element, or `translate="no"` when there is nothing in it to translate: `DeltaBadge` has it, or a sign flip would put the new arrow beside the old figure.

### Tab title

`DocumentTitle` (`components/layout/document-title.tsx`) names the open project, its org and the section in the tab title, then Pug, separated by middle dots (for example First, Org A, Insights, Pug). The project leads because a crowded tab strip shows only about twenty characters, and two tabs in one org differ only by project; the org follows, since two orgs can hold projects of the same name. A project or org still called `default` (any case), the name signup gives both, is left out: it tells no two tabs apart, so a fresh account's tab names only the section and Pug.

- The signed-in shell mounts it, so sign-in, the org picker, the consent page and shared dashboards say `Pug`, and it puts `Pug` back when the shell unmounts.
- It names a project only when the URL names it: `ProjectSync` keeps the previous project active while the URL's own is not found.
- A page is named after its section (`SECTION_LABELS` in `components/layout/sections.ts`, which the sidebar's links read too), never after what it shows: a profile's ID is often an end-user's email, and a title lands in browser history and sync.
- Page views don't carry it to our own analytics: `maskEvent` pins `$pageTitle` to `Pug` (see Dogfooding).

### Printing

The shell prints the page panel as one flowing page, edge to edge, through `print:` classes on `App.tsx`'s wrapper and inset (with `!`, since the inset's `peer-data` and responsive variants outrank a plain class) and the unlayered `@media print` block at the end of `src/index.css`. That block hides the sidebar by its `data-slot`, every portal through `body > :not(#root)`, and toasts by `[data-sonner-toaster]`: sonner draws them inside `#root`, fixed, so Chrome would print one on every page. It also sets `print-color-adjust: exact` so a dark theme prints dark, and `@page { margin: 0 }`.

- A control takes `print:hidden`. A part the page holds back prints a line saying what is missing, as the session page's `6 more steps not shown` does.
- The session page's Copy for AI leaves out details that could identify the visitor unless the person unticks its box, which is ticked again every time it opens. An auto property the SDKs add that could identify a visitor belongs in `IDENTIFYING` in `ai-json.ts`. With the box ticked, every address or path loses its query, custom properties' included: an SDK puts some there (a form's action, a Flutter screen's route), and Flutter sends a route, not an address, as `$url`.
- happy-dom has no print and no layout, so a print change is checked in Chrome's print preview, or with `page.pdf()`, not by tests alone. It does apply `@media` rules for its media type: `print.test.tsx` reads the block from `index.css` and checks what it hides. In Playwright, reset an `emulateMedia` with `media: null`: `page.pdf()` prints with whatever media is emulated, so after `'screen'` it prints the screen layout.

### Source maps

`@sentry/vite-plugin` (`vite.config.ts`) uploads hidden source maps to Sentry when the build's environment has `SENTRY_AUTH_TOKEN` and `SENTRY_PROJECT`: the Cloudflare Pages build settings for production, never `.env`, which Vite doesn't load into `process.env`. An organization token names the org and its region itself. The maps never reach `dist`, and the release is the commit. Without a token the plugin is off and the build is byte-identical, so **CI never runs any of this**: a bump of the plugin, or of the `sentry` CLI it uploads through, is first exercised by a deploy.

- **The CLI misses a debug ID in backticks.** Since `sentry` 0.49 (plugin 11.12) the upload counts a chunk's debug ID only when the snippet quotes it, and Rolldown's minifier prints strings in backticks, so the CLI prepended a second snippet to every uploaded copy and shifted its map a line: the build said "Successfully uploaded" and no frame would have resolved. `quoteSentryDebugIds` swaps the quotes back after minification, one character for one so the maps hold, and fails the build if the snippet changes shape. Drop it once the CLI accepts backticks.
- **MapLibre's worker gets a map the plugin never sees.** Vite's worker build follows `build.sourcemap` but runs none of the app's plugins, so `filesToDeleteAfterUpload` removes it.
- **A transform of ours has to return a map**, or `map: null` when it moves no line (`alignYDomainToAxisTicks`). Otherwise Rolldown warns `SOURCEMAP_BROKEN` and that file's frames resolve wrong.
- **Check a bump against the uploaded bytes, not the log.** Each uploaded chunk must equal the shipped one plus a trailing `//# debugId=` line, and its map must resolve a known string to its source line. The broken upload above logged success too.
- Nothing in the build reports telemetry: `telemetry: false` covers the plugin, `SENTRY_CLI_NO_TELEMETRY` the CLI.

### Backend Auth Model

- JWT in `sub` claim = customerID (not email)
- Org + project auto-created on signup
- Unauthenticated sign-in: magic link (`/magic-link?token=...`), a server-configured OIDC provider (`/oauth/callback`, Authorization Code + PKCE), or an org's SSO connection (`/oauth/callback/<connectionId>`, found through `DiscoverSignIn`). Google uses the same generic OIDC path.
- External sign-in: fetch safe provider settings from `GetAuthConfig`; every provider, including Google, uses Authorization Code + PKCE and `/oauth/callback`. A connection isn't in `GetAuthConfig`, so its config rides the redirect in sessionStorage, and the callback refuses a code that lands on another path (OAuth mix-up). The callback sends `providerId` (or `connectionId`), code, PKCE verifier, redirect URI, and nonce to `CompleteOIDCSignIn`; the server performs the token exchange, so provider secrets and tokens never enter the dashboard.
- Dashboard endpoints need JWT (handled by interceptor)
- Project-scoped endpoints need JWT + `x-project-id` header
- SDK endpoints (devices, events, profiles) use API key auth; not called from this frontend
- An in-tab sign-in can switch accounts (a signed-in visitor opening another account's magic link), which is why `applySessionAtom` resets the workspace in the same pass as the token: `/magic-link` and `/oauth/callback` navigate into the app in the same tick, and a workspace still standing then has `ProjectRedirect` send the new account to the old one's project ("Project not found"). `WorkspaceBootstrap`'s switch effect is for another tab's sign-in, and skips a workspace that is already idle, since a second reset would cancel the bootstrap the first one restarted. `App.test.tsx` "signing in as someone else in this tab" guards it.

### Turnstile

`RequestMagicLink` and `SignInWithEmail` carry a Cloudflare Turnstile token when `GetAuthConfig` returns a `turnstileSiteKey`. Without a key nothing changes: no script, no widget, an empty token. `auth/turnstile.ts` loads the API and `auth/use-turnstile.ts` drives the one widget on the sign-in page.

- **`api.js` loads from `challenges.cloudflare.com`, never from a bundled or self-hosted copy.** Cloudflare breaks a proxied or cached one. It loads only on the sign-in page and only with a key, so a deployment with the check off never contacts Cloudflare. A Content-Security-Policy added later must allow that origin for scripts and frames.
- **With a key, `take()` never lets a request go out without a token.** It waits for one that isn't ready. It resets the widget as it hands one out, because a token works once and a wrong password spends it too. It returns `null` when the widget errors or can't load.
- **The refusals are mapped on the code, like OAuth's, but only on an error that carries a detail.** On these two RPCs only the check answers `PermissionDenied` (`TURNSTILE_FAILED`) or `Unavailable` (`TURNSTILE_UNAVAILABLE`), but Connect turns a proxy's bare 403 or 429/502/503/504 into the same codes. The server's own refusal always carries an `ErrorInfo` detail, and a status-derived error never does. A `PermissionDenied` fetches the config again. That covers a page opened before the keys were set or rotated, and a failed first fetch.
- **The widget is `interaction-only`**, an empty box until Cloudflare wants a click, and an empty box adds no gap to the form's `space-y` stack. Cloudflare's test site keys work on localhost with the dummy secrets in the backend's `.env.example`, since a real secret refuses their tokens: `1x00000000000000000000AA` always passes, `3x00000000000000000000FF` forces the click.

### Saved accounts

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

### MCP connections

Claude, ChatGPT and other MCP clients send people to `/oauth/authorize` (`pages/oauth-authorize.tsx`) to connect. The path is the backend's: it publishes the dashboard's URL plus `/oauth/authorize` as its OAuth authorization endpoint, so the route can't move on this side alone (its `docs/architecture/mcp-oauth.md` has the design). Settings > AI connections lists and revokes what was approved.

- **The consent page mounts no workspace.** App draws it on the auth canvas, after the signed-out check and before org selection, never through the router, whose catch-all `ProjectRedirect` would drop the client's query. It lists every project itself, so `mountsWorkspace` skips `WorkspaceBootstrap` and `LandingPreload` there, as on `/shared/`, and tells the theme and analytics identity not to wait for one. A signed-out visitor signs in at the same URL. An OIDC sign-in started there, a configured provider's or an SSO connection's, saves the URL (`pendingOIDCReturn` in `auth/oidc.ts`, 10 minutes) and the callback returns to it, across the second sign-in the SSO screen can start too.
- **An app is named by its host.** `clientName` is whatever the client's metadata document says; `clientHost` is where Pug fetched that document from. So the consent heading and the AI connections page lead with the host and show the name in small print.
- **Allow approves the request the page described**, kept in the view beside the server's answer, not whatever the address holds by the time it is pressed.
- **Every URL back to the client is the server's** (Allow, Cancel, a bad request's way back), followed with `location.replace` and only when https or http on a loopback host. The page never builds one.
- **Refusals are told apart by their `ErrorInfo` reason**, read by `errorReason` (`lib/rpc-error.ts`) straight off the wire, since `google.rpc.ErrorInfo` isn't generated here. Only `MCP_AUTHORIZATION_INVALID` has a way back, in its `AuthorizationError` detail.
- **Its form never renders in a frame.** `public/_headers` denies framing `/oauth/authorize`; Cloudflare's asset server matches those rules on the request path, so they reach the SPA fallback. The page refuses a frame itself as well, for a server that sends no such headers.
- **It names the person, their orgs and projects outside `<main>`**, so it carries its own capture marker.
- **The AI connections tab is dropped where `ListGrants` says OAuth is off**, and kept with a load error anywhere else. An `Unimplemented` from a backend without the service drops it too, but only same-origin: CORS is mounted per service, so across origins that backend's 404 fails the preflight and reads as `Unknown`, as it does for Billing and SSO. Ship the backend first. The tab bar and the page share a request in flight (`ai-connections/grants.atoms.ts`).

### Demo

The read-only demo signs everyone in as one shared viewer (`demoSignInAtom`), and runs only on its own origin (demo.pug.sh), so entering it never costs a signed-in visitor their session.

- **One build serves both origins** once `VITE_DEMO_ORIGIN` and `VITE_APP_ORIGIN` are two different http(s) origins (otherwise the demo is off, with a console warning once either one or `VITE_DEMO_ENABLED` is set), and `isDemoHost()` (`auth/demo.ts`) tells them apart. localStorage is per origin, so a demo session on the demo's origin can never replace a real one. The demo's origin has no sign-in: a signed-out visitor gets a demo session on whatever page they opened, "Sign up free" links to the app's origin, and the demo viewer gets no Sign out, since it would only start the demo again. A dead demo session re-mints there, so the transport skips its "sign in again" toast. The demo's origin has to be in the backend's `PUG_CORS_ORIGINS` before the variables are set.
- **The app's `/demo` only hands off to it**, query included (campaign tags), and never touches the session. It stays because marketing links point at it. A load of it leaves from `main.tsx` before React mounts: a session's first requests can refresh its token, and leaving mid-refresh strands the old one, which the backend reads as reuse and revokes the session. App's own hand-off only serves the sign-in page's link. Anywhere else `/demo` is an ordinary path, so with either variable unset there is no demo at all (locally, `http://demo.localhost:5173` serves as the demo's origin), and the sign-in page's `VITE_DEMO_ENABLED` link stays hidden.
- **The app's origin still holds demo sessions minted before the split** (2026-10-22). A refresh token slides for 90 days, so there the banner's "Sign up free" still signs out to the sign-in page.

`App.test.tsx` "the demo" has a test for each bullet; `auth/demo.test.ts` covers the variables.

Crawlers are kept off the demo's origin, because each load they render mints a demo session (Google's renderers minted thousands a day in October 2026). Both origins get the same `public/robots.txt`, so `functions/robots.txt.ts`, a Cloudflare Pages Function, answers `Disallow: /` on the demo's origin and hands every other host the static file. It reads the same two variables, which Pages also passes to Functions.

The Pages project's production `*.pages.dev` alias serves the same build under another name, so `public/_headers` sends it `X-Robots-Tag: noindex`; previews get that header from Cloudflare by default. Deindexing takes the noindex, not a `Disallow`: Google keeps a blocked URL in its index, since it can never fetch the page to see the header. `_headers` doesn't reach a Function's response, so a route moved into `functions/` has to set the header itself.

### What's new

The sidebar's What's new list (`components/changelog/`) reads the docs site's changelog feed, `https://docs.pug.sh/changelog/feed.json`. Entries are written in the docs site's `src/content/changelog/`, so publishing one needs no app change. That repo builds the feed, and its shape is a contract with every deployed dashboard: fields are added, never renamed or dropped, and `parseFeed` refuses a newer `version`.

- **Off unless the deployment opts in.** `VITE_CHANGELOG_ENABLED`, exactly `true` trimmed, turns it on, in Pug Cloud's build settings. Unset it stays off, since a self-hosted build would otherwise announce features it may not have. The air gap keeps it off even when set. `changelogUrl()` reads both beside the address in one expression, so a bundle with it off holds no address. Until a read succeeds, or when the feed lists nothing, the button isn't drawn; a failed refresh keeps the last list. Tests run with it off; a test of the button stubs it on.
- **A megaphone in the sidebar footer's last row**, before the theme switch and the sidebar toggle, opens the list and carries a dot while anything is unread. The list holds every entry the feed sends, pins first, so opening it marks nothing read that it didn't show; it keeps a mark on what was unread when it opened.
- **Read state is per browser** (`pug:changelog`: the slugs seen, the newest 100, or every one the feed lists if it lists more). Marking read adds to it rather than replacing it, so a tab holding an older list can't un-read what a newer one read. Null until the first feed with entries lands, which then counts as read, so a new member doesn't open the app to a dot over months of history. A refused storage write still reads for the session.
- **Summaries are Markdown**, rendered through `renderMarkdownHTML` (`lib/markdown.ts`, shared with markdown tiles) with links opening in a new tab. The docs feed rewrites site-relative (`/...`) links to absolute ones; any other relative link would resolve against the dashboard.
- **The mobile header's sidebar toggle carries the unread mark too** (`ChangelogUnreadMark`, from `whats-new.tsx`), since the sidebar is a closed sheet there. It is also what loads the feed on mobile, because the closed sheet doesn't mount the footer.
- The feed is read on mount and again when the tab becomes visible, at most hourly, failed reads included. A read with no entries logs one console warning naming why.

### Air gap

A dashboard built with `VITE_AIR_GAP=true` contacts nothing on its own: its own origin and its API, plus any address its data or its members name. Without it, a build reaches what Pug hosts, as production does.

- **`VITE_AIR_GAP` opts out.** Exactly `true`, trimmed, turns off what Pug hosts: the theme catalog on `themes.pug.sh`, `favicons.pug.sh`, the changelog feed on `docs.pug.sh` (What's new, even where `VITE_CHANGELOG_ENABLED` turns it on), and the `pug.sh` and `docs.pug.sh` preconnects, which `scripts/preconnect-links.ts` writes into `index.html` at build time. Anything else, unset included, reaches them.
- **`VITE_THEME_REPOSITORY` names the default repository**, in place of `themes.pug.sh`: an https address with an optional path. It works with the air gap on, so an internal repository can be the default, and a bad one is ignored with one console warning. `defaultRepository()` (`theme/repository.ts`) gives the address or null. "None" is never `''`: `themeFileUrl('', ...)` builds a same-origin path, and `parseThemeFileUrl('', url)` matches anything starting with `/`. A theme's file is built from the `repository` its catalog entry carries, so no write path can see a null.
- **The air gap covers only what Pug hosts unasked.** What a deployment names itself still applies with it on: a repository address, `VITE_MAP_ASSETS_URL`, a Sentry DSN, dogfooding keys, a Turnstile key. So does an address in customer data: `IdentityAvatar` and markdown tiles load an https URL with no click, which keeps internal picture hosts working, and on a network with partial egress that request goes out. The promise is "nothing on its own". The hard guarantee is a Content-Security-Policy on the web server that serves the dashboard.
- **Read the switch beside the host, in one expression:** `(import.meta.env.VITE_AIR_GAP ?? '').trim() === 'true' ? null : 'https://...'`. Vite inlines the value and the minifier drops the branch, so an air-gapped bundle holds no address. A shared `airGapped()` from another module keeps the host in the bundle, because the call isn't inlined. That is why the read repeats.
- **Never judge a bundle built without `VITE_API_BASE_URL`.** With none, `network/transport.ts` compiles to an unconditional `throw`, the bundler drops everything after it, and hosts vanish for the wrong reason. CI's build sets it for that reason, beside `VITE_AIR_GAP`.
- **Two guards, because the next outside host will arrive quietly, in a useful feature.** `scripts/outside-hosts.test.ts` makes every origin in our own source say why it's safe. `bun run check:air-gap` fails a `dist` holding `themes.pug.sh`, `favicons.pug.sh`, `docs.pug.sh/changelog` (by path: the rest of the docs host is only linked to) or a preconnect. A check of every host in the bundle wouldn't work: `dist` holds dozens of dependency strings that make no request.

### Filters & Query Semantics

- Shared insights proto now uses grouped global filters:
  - `QueryRequest.filter_groups` + `filter_groups_operator`
  - `SegmentUsersRequest.filter_groups` + `filter_groups_operator`
  - Do not send legacy top-level `filters` in these requests.
- Current frontend behavior for global filters:
  - If no event kinds are selected, use the base/unscoped schema.
  - If event kinds are selected, show only property keys common to all selected kinds (intersection for auto/custom keys).
  - Keep profile keys available in global filters.
- Event-row filters are event-scoped (`kindFilter`) and should only show properties for that event kind.
- **Bot-only data forces include_bots.** Only bot-tagged rows carry `crawler_request` (a site's server reports it through `@pug-sh/crawlers`) and the `$bot`, `$bot_reason` and `$crawler_*` properties, so a query that reads one (a kind, a breakdown or top-K dimension, or a filter) is sent with include_bots and the bots chip shows locked (`readsBotOnlyData` / `specReadsBotOnlyData` in `lib/crawlers.ts`). Negations (`not equals`, `not contains`, `not in`, `is not set`) don't force: they also match every row without the property, which is mostly people. Only the user's own choice persists: Insights writes it alone to `bots`, Events never writes the forced value into `includeBotsAtom`, and the tile editor doesn't read a crawler tile's saved flag back as a choice, so editing the tile into a people query drops bots again.
- Value input UX:
  - Always allow free text for values (suggestions are optional, not required).
  - Multi-value operators (`in`, `not in`) support manual multi-entry via Enter/comma + Add. `contains` / `not contains` are single-value (substring match): the backend's `PropertyFilter` CEL constraints require a non-empty `value` and forbid `values` for them, so they are not list-arity.
  - Presence operators (`is set`, `is not set`) are no-value operators and should commit immediately.
  - **Coded values are stored as codes and shown as names.** `$country` (ISO alpha-2), `$continent`, `$locale`, `$crawler_category` and `$crawler_verified` go through `lib/property-values.ts` in the value picker, filter chips, breakdown legends, top-K rows and user-flow nodes. For the closed sets (all but `$locale`), typed text resolves to the code by code, name or alias, ignoring case and accents, because the backend matches exactly. `$locale` has no closed set: a tag is named only when canonical (ingest canonicalizes it), and the single-value input shows the tag, since a name can't be typed back into one. A value with no name renders in mono, so unresolved text never reads like a code that matched. The picker lists every country below the ones seen recently; that list copies the backend's `geo.countryCodes`, so change both together.

### TypeScript Style

Prefer implicit types; don't annotate what TypeScript can infer:

- **No return types on functions** unless the inferred type would be wrong or the function is exported from a shared library with a complex return shape
- **No explicit variable types** when the RHS makes it obvious (`const x = 'hello'` not `const x: string = 'hello'`)
- **No redundant generics** on `useState`/`useRef` when the initial value already has the right type (`useState(false)` not `useState<boolean>(false)`)
- **Keep generics** when removal would change the type: `useState<T[]>([])` (infers `never[]` without it), `useState<T | null>(null)` (infers `null`), `atom<T[]>([])`, `useRef<HTMLElement>(null)`
- Prefer `if`/`else` or small helpers over ternary operators that span multiple lines
- When a file still needs to coordinate several concerns, separate major sections with blank lines and short section comments instead of letting logic blur together

### Biome

Config in `biome.json`: 2-space indent, no semis, single quotes, 120 char width, trailing commas, and import organization enabled.
