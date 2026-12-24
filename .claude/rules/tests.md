---
paths:
  - "src/**/*.test.{ts,tsx}"
  - "src/test/**"
  - "scripts/*.test.ts"
  - "vitest.config.ts"
---

# Tests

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
