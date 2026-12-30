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
  - "src/lib/fresh-tab*"
---

# Loading

A page draws what it knows at once, and nothing on screen moves when the rest arrives.

- **Text that never changes is drawn from the start, and grey blocks hold the room of the rest.** `Skeleton` is `bg-muted-foreground/15`, or `/8` over a chart's or a map's area. A table keeps its real head over `SkeletonRows`, with a `<colgroup>` where the answer would move its columns. `PendingFigure` holds a big number and `TimelineSkeleton` a timeline. Sibling margins collapse, so compare a block's place in the browser, loading beside loaded.
- **`null` means not answered yet, and only an answer can be empty.** An empty array, or a loading flag that starts false, reads as "nothing here" until the first effect runs. `useDebouncedQuery`'s `loading` is such a flag: check its `data` for undefined, or its `dataKey` against the query. An empty state also has to belong to the query on screen, or a changed filter shows the last one's.
- **Rows stay up while they are asked again.** `useLastAnswer` holds a list's first page past its unmount, with the query it answers, so a page never starts from another project's rows. A change of account drops them all (`resetWorkspaceAtom`). A reload that fails says so above the rows (`LoadError`). Lists someone edits (Members, API keys) and a single session start fresh.
- **The app's frame is there before the workspace.** Until bootstrap is done, App draws `SidebarSkeleton` and `PageFallback`, which draws what the address says. `ProjectSync` holds a page there until its project is active: a page drawn without one says "Select a project first".
- **`LinkPrefetch` downloads a page's code when a link to it is pointed at, focused or pressed**, and not at startup, since some pages bring the rules engine. React keeps a suspended page's fallback up for at least 300 ms, so late code costs at least that.
- A scrollbar's room is always kept, or a page that outgrows the window shifts sideways. The panel outlives the page in it, so the router's `StartAtTop` opens each one at its top.
- `LoadingSpinner` shows only once a wait has lasted half a second. It is for code on a slow connection, and for a shape nothing can tell ahead.
- A pressed button keeps its width: `BusyLabel` draws the spinner over the label.

## Opening on the last visit

`data/remembered.ts` keeps the open org, its projects, the Overview's event list and the last dashboard open in this browser, so a page asks its questions a trip sooner.

- **It is only a head start.** Everything is asked for again behind the page. An org or project that came back the same keeps its object, since most pages key their queries on it and a new one would send them all again.
- The page's code comes first: `WorkspaceBootstrap` opens the copy once the code is in, or React's 300 ms fallback takes back most of the gain.
- **Live's events are asked for at startup too** (`prefetchLiveEventsAtom`), before the map's code is in, which is the app's largest download. Only the page's first question takes that answer.
- What is gone since is closed. A deleted project gives way to another on the same page, or to "Project not found" when the address named it. An org the member was removed from closes as though they had left it.
- Some visits take the usual way: a link to a project the copy doesn't hold, a sign-in that joined an org, an org with no projects, and an address with a page but no project (`/settings/billing`), which would lose its page.
- An empty event list is never kept, or the setup screen would show for a moment over a project's first events.
- A dashboard that changed since shows as it was until the read lands, as one opened from the list does (`dashboards.md`).
- The copy is one customer's, stamped like `lastProjectAtom`, and gone at sign-out.

## A newer version in an open tab

A tab that nobody has touched for four hours reloads by itself once there is a newer version (`lib/fresh-tab.ts`), since an old one would save a dashboard in its own way. It never does in the background, where every reload would count as a visit.

- **What somebody sets up on a page, and neither its address nor the browser's storage holds, takes `data-lost-on-reload`**, and only while there is something to lose: `data-lost-on-reload={isPicked || undefined}`. It goes on something that is always drawn: the filter on Notes is gone in a period without notes, and is still there for the next one. A page that always has it never gets a newer version. Typed text, a form in use, an open menu or dialog and unsaved changes to a dashboard are found without it. How far somebody had read may be lost, such as the scroll position or an open row.
- **A period's name isn't in the address**, whose two times mean those days to whoever opens the link. It stays beside them in the browser's history (`namedRange`), so a reload keeps "Last 7 days". A page gets it from `readTimeGranularityQueryParams()` with nothing passed to it, and writes the period back, which has moved on with the clock. What is kept there is written by one version and read by the next, so keep it this small.
