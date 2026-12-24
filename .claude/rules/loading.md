---
paths:
  - "src/App.tsx"
  - "src/pages/routegen/**/index.page.tsx"
  - "src/pages/{router,routes,page-fallback,link-prefetch}*"
  - "src/data/{remembered,workspace.atoms}*"
  - "src/hooks/{use-last-answer,use-debounced-query}*"
  - "src/components/{skeleton-rows,pending-figure,busy-label,loading-spinner,load-error}*"
  - "src/components/ui/skeleton.tsx"
  - "src/components/layout/sidebar-nav.tsx"
---

# Loading

## Loading

A page draws what it knows at once, and nothing on screen moves when the rest arrives. A spinner belongs inside a button someone pressed.

- **Text that never changes is drawn from the start, and grey blocks hold the room of the rest**: `Skeleton` from `components/ui/skeleton`, in `bg-muted-foreground/15`, or `/8` over a chart's or a map's area. A table keeps its real head over `SkeletonRows`, with a `<colgroup>` where the answer would move its columns. `PendingFigure` holds a big number, `TimelineSkeleton` a timeline, and `OverviewSkeleton`, `DashboardSkeleton` and `SharedDashboardSkeleton` a page. Sibling margins collapse, so check a block's place in the browser, loading beside loaded.
- **Null means not answered yet, and only an answer can be empty.** An empty array, or a loading flag that starts false, reads as "nothing here" until the first effect runs: Events said "No events found" for an instant on every visit, and Insights "No data yet" over a chart opened from a link. `useDebouncedQuery`'s `loading` is such a flag, so check its `data` for undefined or its `dataKey` against the query instead. An empty state also has to belong to the query on screen, or a changed filter shows the last one's.
- **Rows stay up while they are asked again.** `useLastAnswer` (`src/hooks/`) holds a list's first page past its unmount, so a return visit starts from it. The answer carries its query, so a page never starts from another project's rows or another filter's. The rows are drawn in the commit after the page's first, which is all the click that opened it waits for: in that one, a hundred of them held the click up for half a second and more on a slow machine. An answer that lands before they are up is flushed, or React draws both lists before the browser paints either. The price is that Back on a phone lands near the top, not at the row it left. A reload that fails says so above the rows (`LoadError`), beside Refresh where there is one, since nobody saw it under a hundred of them. The lists someone edits (Members, API keys) and a single session start fresh. A test without a `Provider` shares the default store, so `src/test/setup.ts` clears it.
- **The app's frame is there before the workspace.** Until bootstrap is done, App draws `SidebarSkeleton`, whose menu is the real one, and `PageFallback`, which draws what the address says (a section's name comes from `sections.ts`). The Overview gets no tiles there: its own page draws `OverviewSkeleton` until it has an event list, the last visit's or the server's. The project list can land after the org, so `ProjectSync` holds a page on `PageFallback` until its project is active: a page drawn without one says "Select a project first".
- **`LinkPrefetch` downloads a page's code when a link to it is pointed at, focused or pressed.** Not all of it at startup: five pages come with the rules engine (see ConnectRPC Transport). A page whose code is late waits at least 300 ms, as long as React keeps a suspended page's fallback up.
- **A scrollbar's room is always kept**, by the page panel (not on Live) and by `<html>` on a shared link, or a page that outgrows the window shifts sideways. The panel outlives the page in it, so the router's `StartAtTop` opens each one at its top.
- **`LoadingSpinner` shows only once a wait has lasted half a second.** It is left for code on a slow connection and for a shape nothing can tell ahead: a person until their profile lands. How many domains an org has is as unknown, so Settings draws the sections and a small spinner, as late, beside Add domain.
- **A pressed button keeps its width**: `BusyLabel` draws the spinner over the label.

## Opening on the last visit

The app starts from what the last visit left open, before the server answers. `data/remembered.ts` keeps the open org, its projects and the Overview's event list in this browser. `WorkspaceBootstrap` opens the org and its projects once the page's code is in, so the page asks its questions a trip sooner, and the Overview's boot prefetch (`prefetchOverviewSchemaAtom`) shows the event list.

- **It is only a head start.** The org and its projects are asked for again behind the page (`openRememberedAtom`), and so is the event list. A request for the org or its projects that fails is sent once more, and if that fails too, the copy stays until a reload. An org or project that came back the same keeps its object: most pages key their queries on it, and a new one would send them all again.
- **The code comes first.** A page opened before its code is in suspends, and React then keeps a loading screen up for 300 ms: most of what this saves. A download that hangs is waited for 2 s, no longer.
- **What is gone since is closed.** A deleted project gives way to another on the same page, or to "Project not found" when the address named it. An org the member was removed from is closed as though they had left it (`closeOrgAtom`).
- **Some visits take the usual way:** a link to a project the copy doesn't hold, a sign-in that joined an org, an org with no projects, and an address with a page but no project (`/settings/billing`), which would lose its page if the remembered project or the session is gone. A project with no events opens from the copy like any other. Only its empty event list isn't kept, or the setup screen would show for a moment over its first ones.
- **The copy is one customer's**, stamped like `lastProjectAtom`, and gone at sign-out.
