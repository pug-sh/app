# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Dashboard frontend for Pug, an analytics and communication platform (similar to CleverTap) built for growth managers. React, Vite, TypeScript, Jotai and Tailwind, talking to the backend over ConnectRPC (JSON).

## Commands

```sh
bun run dev             # Dev server
bun run build           # Typecheck, tests included, then the production build
bun run test            # Vitest, once. One file: bun run test src/lib/email.test.ts
bun run test:watch      # Vitest, watching
bun run lint            # Biome (format, import order), then oxlint for unmarked text. Fixes what is safe to fix
bun run lint:ci         # The same, changing nothing
bun run knip            # Unused files, exports and dependencies
bun run text:extract    # Every language's file in src/locales, from the text in the code
bun run text:check      # Fails when src/locales is behind the code, or a language lacks a text
bun run generate        # TypeScript clients in src/api/genproto, from the backend's protos
bun run generate:themes # Pug's CSS, the theme fonts and the theme JSON Schema, from src/theme
bun run check:air-gap   # Fails a dist that reaches a host Pug runs (a build with VITE_AIR_GAP=true)
```

CI runs `lint:ci`, `text:check`, `build`, `check:air-gap`, `knip` and `test`. `.env.example` explains the build settings.

`bun run generate` reads `proto/`, a gitignored symlink to the backend checkout: `ln -sfn "$(go env GOPATH)/src/github.com/pug-sh/pug/proto" proto`. Commit what it writes. A new event kind then fails `every-kind-draws.test.ts` until `event-cards/heroes.ts` draws it, and a new file of events until `event-cards/families.ts` lists it. A new error reason fails the typecheck until `lib/error-reasons.ts` has it (`network.md`).

## Area rules

What holds in one area only is in `.claude/rules/`. Claude Code loads a file there when it opens code the file's `paths:` name, but not for a search or a shell edit. So read the one you need before planning a change in its area.

| File | Covers |
| --- | --- |
| `analytics.md` | Pug reporting its own use: what an event may carry, identity |
| `appearance.md` | The theme list, following an official theme, project defaults |
| `auth.md` | Sign-in, sessions, saved accounts, Turnstile, the consent page for MCP clients, the demo |
| `billing.md` | Plan, free allowance, billed usage, checkout |
| `charts.md` | The vendored charts, the wrappers around them, what to do after an add |
| `colour.md` | Event and breakdown colours, the contrast model, dark mode |
| `dashboards.md` | Opening, stored answers, comparing, adding and copying tiles |
| `deploy.md` | Files missing during a deploy, source maps, the air gap, knip, Renovate |
| `goals.md` | What a goal counts, where it leads, saving only what changed |
| `icons.md` | Browser, OS and device marks, Twemoji |
| `ideas.md` | Ideas: what the page says, and what it never does |
| `insights.md` | Aggregations, filters, limits, granularity, number formats, analysis options, links out of a tile |
| `loading.md` | Placeholders, lists asked again, opening on the last visit |
| `network.md` | Transports, token refresh, validation, wording and reporting errors |
| `overview.md` | The usual band, tiles built on scroll, setup snippets |
| `replays.md` | Playing a recorded visit, the list of them, and what in one can't be trusted |
| `settings.md` | Tabs, rows that save on their own, Tracking health |
| `shell.md` | Tab title, printing, What's new |
| `tests.md` | What a test here has to do, and what happy-dom can't |
| `themes.md` | The theme engine: format, modes, validation, fonts, first paint |
| `translation.md` | Marking text, the languages, page translators |
| `typography.md` | Fonts, weights, changing the face |

When you add to these files:

- A rule goes in its area's file. It belongs in this one only if it holds everywhere.
- Give a new file a `paths:` list, or it loads in every session.
- Write what the code can't say: a decision and its reason, a fact about another system, a trap that spans files. What one line does goes in a comment on that line.
- Rewrite what your change makes untrue. Leave out dates, pull request numbers and how things used to be.

## Never edit by hand

- `src/components/charts/` and `src/components/shimmering-text.tsx` are bklit's. Wrap them instead (`charts.md`).
- `src/api/genproto/`, `src/theme/generated/` and `schemas/theme/` are generated.
- `public/twemoji/` and `src/lib/twemoji-manifest.txt` belong to a sync job (`icons.md`).
- `src/theme/__fixtures__/` pins how Pug looks. Never regenerate it.

`src/components/ui/` is shadcn on Base UI primitives: compose with the `render` prop, not `asChild`. After any `bunx shadcn@latest add`, `git diff` the whole tree, since it also rewrites `src/index.css`, `src/lib/utils.ts` and `package.json` (`charts.md` lists what to revert).

## Code layout

- **Pages** are `src/pages/routegen/<name>/index.page.tsx`, served at `/p/:projectId/<name>`. A `[id]` folder is a parameter. Vite finds them at build time, so nothing is registered, and files beside a page aren't routed. A page with several views at one address lists itself in `VIEW_TAILS` (`pages/routes.ts`): a child page would remount and load again.
- Pages outside a project (sign-in, shared dashboards, consent) are in `src/pages/`, and `App.tsx` draws them.
- **Feature code stays with its feature**, "pure" helpers included. `src/lib/` is only for what several features share, and `src/components/event-filters/` for filter logic.
- **Split a page that grows too large into components and pure helper modules beside it**, and keep its state inline, as the Insights page does. A custom hook is for behaviour several places share (`src/hooks/`) or one self-contained unit, such as `use-dashboard-editor.ts`. Never spread one page's state over several hooks.

## State and requests

- Shared state is Jotai atoms: no Redux, and no React Context for app state. State only one page reads stays in its `useState`.
- RPC clients are atoms in `src/api/rpc.ts`, async work is a write atom, and what persists uses `atomWithStorage`.
- The transport adds the JWT. A project-scoped endpoint also needs `{ headers }` from `projectHeaderAtom`, which holds only `x-project-id`.
- An answer can land after the org, project or account has changed. Check that it still belongs before committing it.
- Show a failure with `toastRPCError` or `rpcErrorMessage`. The transport has already reported a failed request, so pass that error on as it is, never wrapped in a new one.
- Forms check input with a Zod schema (`zodResolver`). The transport's proto check is only a safety net. An address is checked with `EMAIL_PATTERN` (`lib/email.ts`), never zod's `.email()`, whose rule isn't the server's.
- A page with both a time range and a granularity uses the helpers in `lib/granularity.ts`, or the server refuses the pair.

## Design

Light and minimal, on purpose. Don't add visual or interaction weight.

- **No cards.** Sections are divided by `SectionHeader`. A tile takes `TILE_SURFACE` (`lib/tile-surface.ts`), never a border and ground of its own.
- **No nested menus**: one level at most. Prefer expanding in place and inline inputs.
- **No modals for simple actions.** Create and edit inline, and confirm through the button's own state.
- **12px is the smallest type** (`text-xs`). A micro-label gets its emphasis from `uppercase tracking-wider text-muted-foreground`.
- **Corners are soft.** The `--radius-sm` to `--radius-xl` ramp is hardcoded, so changing `--radius` alone does almost nothing.
- **Tables are plain `<table>` elements.** Heads: `text-xs font-medium text-muted-foreground uppercase tracking-wider`. Rows: `border-b border-border/50 transition-colors hover:bg-muted/40`. Edit and delete appear on hover, and always on a touch screen (`opacity-0 focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100`).
- **An empty state is a faded icon and one or two lines.** No illustration, no big call to action, no wizard.
- Icons are `lucide-react`'s. IDs and codes are `font-mono`. Times use the 24-hour clock, with `HoverSwap` between relative and absolute. Links are `text-link hover:underline underline-offset-4`.
- **Bundle or self-host every UI asset**, never a CDN. `scripts/outside-hosts.test.ts` lists each outside host the app names with why it's safe, and fails on a new one.

### Type and colour

- **Two weights.** 400 is for everything read, headings and big figures included; `font-medium` marks a label or a control. A weight class on a heading or a display size overrides the theme's own, so leave it off.
- Columns of numbers and values that update live take `tabular-nums`, or they shift as they tick.
- **Text and fills have separate tokens.** Coloured text is `text-link`, `text-positive`, `text-caution` or `text-negative`. `primary` and `destructive` are fills for white text: never use them for text, and never lighten a fill to fix text.
- **An event's colour is `getSeriesColor(name, index)`**, the same everywhere the event appears. A breakdown's splits take `getIndexedColor(i)` instead (`colour.md`).
- What caches a colour keys on `themeRevisionAtom`, never `resolvedThemeAtom`, which two dark themes share.

### Loading

- A page draws what it knows at once, and nothing on screen moves when the rest arrives. `Skeleton` blocks hold the room. A spinner belongs inside a button someone pressed (`BusyLabel`).
- `null` means not answered yet, and only an answer can be empty. An empty array or a `loading` flag that starts false reads as "nothing here" until the first effect runs.

## Text

- **Mark every string a person reads**, or lint fails: `<Trans>`, `` t`...` `` or `plural()` from Lingui (`translation.md`). No file is exempt but vendored code.
- **Then translate it**, or CI fails: `bun run text:extract`, and the `translate` skill. Moving or removing a text needs the first one too.
- Never build a sentence from pieces: languages order words differently.
- Customer data (event names, people, property values) gets `translate="no"`.
- Emoji are drawn with `TwemojiImg`, `TwemojiText` or `TwemojiIcon`, never as native characters. Operator symbols such as `=` and the check mark are type, and stay text.

## Privacy

- **`data-pug-no-capture` on `<main>` keeps customer data out of our own analytics. Don't remove it.** Anything that can show customer data outside `<main>` needs its own: a popup, a toast, a page that stands alone. Element `id` and `class` are still sent, so nothing personal goes in them.
- **An event property is a category, a count or one of our own object IDs.** Never a secret, a filter value, an email, a name or anything a customer typed.
- Count a feature's use with `trackFeature({ featureId, featureName })` in the atom, not the button, so every way in counts.

## Tests

- **Show a regression test failing against the unfixed code**, then restore the fix. Several here looked right and passed against the bug.
- Fake the RPC atoms (`vi.mock('@/api/rpc', ...)`), not the transport. No test reaches the network.
- happy-dom has no layout, no print and nothing on screen. Check those in a browser.

## Style

Biome formats: 2 spaces, no semicolons, single quotes (double in JSX), 120 columns, trailing commas.

- Let TypeScript infer. No return type unless the inferred one is wrong or the function is shared library API with a complex shape. No annotation the right-hand side makes obvious.
- Keep a generic only where dropping it changes the type: `useState<T[]>([])`, `useState<T | null>(null)`, `useRef<HTMLElement>(null)`.
- Use `if`/`else` or a small helper rather than a ternary over several lines.
- In a file that has to hold several concerns, separate them with blank lines and short section comments.
