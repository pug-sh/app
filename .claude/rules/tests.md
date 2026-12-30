---
paths:
  - "src/**/*.test.{ts,tsx}"
  - "src/test/**"
  - "scripts/*.test.ts"
  - "vitest.config.ts"
---

# Tests

Vitest, happy-dom and Testing Library, beside the code they cover. The suite covers load order and state bugs. It isn't a coverage regime.

- **A regression test must be shown to fail against the unfixed code.** Break the fix, watch it go red, restore it. React timing tests are the easiest to write so that they can't see what they're named after.
- **Test through the structure that produces the bug.** The default-project race only shows when `ProjectRedirect` renders inside a `Switch`. Rendered bare, it never unmounts and corrects itself.
- **Fake the RPC atoms, not the transport** (`vi.mock('@/api/rpc', ...)`). A hand-held `batchGet` lets a test decide when a call resolves, which is the only way to land an answer in a workspace that has moved on.
- No test reaches the network: `src/test/setup.ts` replaces `fetch` with one that rejects. Stub it per test, with `serveByUrl` (`src/test/serve.ts`) where a theme picker mounts, since the picker asks for the catalog too.
- `vitest.config.ts` clears the settings a developer's `.env` may hold: `VITE_AIR_GAP`, `VITE_THEME_REPOSITORY` and `VITE_CHANGELOG_ENABLED`. A test that needs one uses `vi.stubEnv`.
- Mount a page that suspends on data inside `await act(async () => ...)`. RTL's `render` is a synchronous act, so the page's retry lands in a queue React drops and the page never renders. A plain `render` passes only until an earlier test in the file has loaded the page's code.
- A second mount is not a reload. The theme atoms read storage when their module is imported, so a second `mount()` first renders the import's values. `reload` in `theme-applier.test.tsx` hands the first render what a real load would have read.
- **A date says its year once that isn't this one** (`fmtDay`, `fmtDate`), so a test that expects "May 3" fails from the next January on. Freeze the clock in the file: `vi.useFakeTimers({ toFake: ['Date'], now })`, and `vi.useRealTimers()` after each.
- A chart needs a size. happy-dom reports its container as 0 by 0, so the chart draws nothing and every assertion passes. Stub `ParentSize` from the vendored `chart-parent-size.tsx`.
- Nothing is ever on screen, since happy-dom's `IntersectionObserver` never reports. A test of a dashboard's tiles, or of the Overview's lower ones, calls `showEverything` (`src/test/on-screen.ts`). Without it, a check that something is absent passes because the whole tile is.
- happy-dom applies `@media print` rules but has no print and no layout, so a print change is also checked in a browser (`shell.md`).
- Tests without a `Provider` share the default store.
