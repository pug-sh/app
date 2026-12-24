# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Dashboard frontend for Pug: an analytics + communication platform (similar to CleverTap). Built for growth managers. React + Vite + TypeScript. Talks to the backend via ConnectRPC (JSON).

## Commands

```sh
bun run dev        # Start dev server (Vite)
bun run build      # Type-check + production build (tsc -b && vite build)
bun run generate   # Regenerate TypeScript proto types from backend protos
bun run generate:themes # Regenerate built-in theme CSS (from src/theme/presets), the fonts a theme can name (from src/theme/fonts.ts) + the theme JSON Schema (from src/theme/format.ts)
bun run format     # Biome formatter (format only)
bun run lint       # Biome check: format + import organization (safe fixes), then oxlint for unmarked text
bun run lint:ci    # The same, reporting only; never writes (what CI runs)
bun run test       # Vitest, single run
bun run test:watch # Vitest, watch mode
bun run knip       # Knip: unused files, exports and dependencies (CI gate)
bun run check:air-gap # Fail a dist that reaches a host Pug runs (CI gate, on a build with VITE_AIR_GAP=true)
```

## Proto Code Generation

Proto definitions live in `proto/`, a gitignored symlink to the pug backend checkout at `$GOPATH/src/github.com/pug-sh/pug/proto` (recreate with `ln -sfn "$(go env GOPATH)/src/github.com/pug-sh/pug/proto" proto`). Generated TypeScript goes to `src/api/genproto/`; these files are tracked in the repo, so commit the regenerated output. After backend proto changes, run `bun run generate` and commit the diff. A new event kind then fails `event-cards/every-kind-draws.test.ts` until `event-cards/heroes.ts` gives it a hero, and a new hero type fails the type check until `event-cards/hero-views.tsx` draws it. The test fills every field of each kind with a sample value, so an event that sends only some of them can still miss its drawing; its card then shows its family's icon, which the same test requires of every kind sent with nothing. A family is a proto file (`commerce_events.proto`), so a new file fails it until `event-cards/families.ts` lists the file and `hero-views.tsx` gives the family an icon. The `--include-imports` flag is required for dependency types (buf/validate, common/v1).

## Architecture

### State Management: Jotai atoms for shared state

All *shared* state is Jotai atoms. No React Context, no Redux. Pattern:

- **RPC clients** are atoms: `atom(get => createClient(Service, get(transportAtom)))` in `src/api/rpc.ts`
- **Async operations** use write atoms: `atom(null, async (get, set) => { ... })`
- **Persistent state** uses `atomWithStorage` (JWT token, theme preference)

State only one page reads is not shared state and stays in `useState` (see Page Decomposition below).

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

### Design Aesthetic

Light and minimal. This is a deliberate design direction; do not add visual or interaction weight:

- **No Cards**: use section divider headers (see below) instead of wrapping content in Card components
- **No nested menus**: no DropdownMenuSub, no multi-level popover trees. Use flat inline interactions: expand/collapse in-place, inline inputs, single-level dropdowns at most
- **No modals for simple actions**: inline editing, inline create forms, confirmation via button state (not confirm dialogs)
- **No external CDN dependencies** for UI assets: bundle or self-host everything. Two exceptions: Turnstile's `api.js` (see Turnstile), and theme files (see Themes): data, not code, fetched only while something names them or a theme picker is open. What Pug hosts, `themes.pug.sh` and `favicons.pug.sh`, can be turned off (see Air gap)
- **12px is the type floor.** `text-xs` is the smallest size in the UI; there is no `text-[11px]`, `text-[10px]`, or `text-[9px]` (all 121 uses were retired). It matches the vendored charts, which label axes at `text-xs` and set tooltip values at `text-sm`. Micro-labels get their emphasis from `uppercase tracking-wider text-muted-foreground`, not from shrinking.
- **Corners stay soft**: `--radius: 0.625rem`, ramp at 8/10/12/16px. A tightening to 6px was tried and reverted; the soft corners are the intended look. The trap if you do retune them: the `--radius-sm/md/lg/xl` ramp in `@theme inline` is **hardcoded, not derived from `--radius`**, and `rounded-md`/`rounded-lg` (115 uses between them) read from the ramp. Only `rounded-2xl/3xl/4xl` derive. Changing `--radius` alone will look like it did nothing.

### Form Validation

Forms use Zod schemas (via `zodResolver` from `@hookform/resolvers/zod`) for client-side validation. Define constraints in the Zod schema (required fields, string lengths, formats) so errors surface immediately in the UI before any RPC call. The protovalidate interceptor still runs on every save as a safety net but is not the primary validation layer for forms.

- **An address is checked with `EMAIL_PATTERN` (`lib/email.ts`), never zod's `.email()`.** The backend's `string.email` is the HTML standard's rule, and zod's own refuses addresses it takes (`bo&co@acme.com`) and passes some it refuses (`bo@acme-.com`). The pattern adds one rule, a dot after the @, so `you@gmail` stays a typo the form catches. A `type="email"` field gets the standard's rule from the browser too, but only when its form submits: Forgot? and a saved row send without submitting, and the invite field has no form, so there the pattern is the only check. `email.test.ts` checks it against the generated rules case by case.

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
