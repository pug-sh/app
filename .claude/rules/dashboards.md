---
paths:
  - "src/pages/routegen/dashboards/**"
  - "src/pages/shared-dashboard*"
  - "src/pages/routegen/insights/add-to-dashboard-button*"
---

# Dashboards

## Opening a dashboard

- **One opened from the list is drawn from the list's copy, then read again.** The list holds every dashboard whole, so nothing on screen waits for the read. Only an answer with a newer `update_time` replaces what is drawn (`dashboardVersion`): tiles saved together share a create time, so comparing whole dashboards finds changes that aren't there. A range or granularity picked before the read lands stays. A copy with no tiles waits for the read. A failed read keeps the dashboard up with a Retry above it, until something newer is drawn; one that finds it deleted takes it down.
- **An edit can begin before the read lands.** A newer version then starts it over when nothing is edited yet; otherwise it ends under the conflict banner at once, since the server would refuse its save. A dashboard found deleted stays up until the edit ends: nothing else shows its draft.
- **A read, a save or a share gives the list its newer copy**, through `keepListedAtom`. Without it, a dashboard saved and opened again before the list is read shows as it was before the save. A list answer that lands later keeps the newer copy too. It never adds a dashboard the list doesn't have, since a late answer would bring back a deleted one.
- **A save's answer has no `share_id`**, so `upsertDashboardAtom` keeps the one the edit began with. The server refuses a save over a share changed since.
- **Sharing reads the dashboard again first.** `Update` overwrites the name and defaults and checks no version, and the page's copy can be older than what is saved.
- **The list loads the code of the dashboard's page** (`prefetch`), so the first one opened doesn't wait for it. A download that fails says nothing until the page is opened (see Files missing during a deploy).
- **Placeholders.** A reload or a direct link shows `DashboardSkeleton`, laid out like the header over a typical dashboard. A tile shows its own until its first answer (`pending`): a bar for a figure and a block for anything else, on the Overview too, whose traffic lists draw grey rows (see Loading).

## Stored dashboard answers

Boards and public links ask the server for stored answers with `max_age`. The Overview and the Insights page send none and stay live. The Overview draws with `DashboardInsightContent` too, so the component asks for stored answers only when a board passes it `refreshes`.

- A tile asks with 24 hours first. An old answer shows at once, its tile saying "Updating…" in muted text (never amber: a routine refresh is no warning), while the tile asks again with the age its granularity allows; if that fails, the old answer stays up with its age in view ("Updated 3h ago", where a recent answer's shows only on hover), unless it fails with not found, which a public link reads as no longer shared. A public link's answer fails tile by tile inside one response, so it keeps old answers tile by tile too (`keepAnswered`), only for a tile still asking the same question in the same zone.
- `OLD_AFTER_MS` in `stored-answers.ts` copies the backend's `tilecache.OldAfter`: keep the two in step. Its midnight rule is wider than the server's: any window running to now is old from the project's midnight, while the server runs only a board's own ranges again then, so another window's answer is asked for again, and shows its age, until that runs out.
- A stored answer holds nothing after it was made, so its chart is filled only that far (`answeredRange`): filled to the request's end, the hours since read as zeros.
- The board shows the time of its oldest answer, comparisons included, beside Refresh. Tiles report to an atom the page creates, so an answer re-renders that line and not the board. Refresh sends `max_age` 0 and moves a rolling window to now; a custom range stays put. A Refresh that fails runs again from the tile's Retry.
- A board's own range stays out of the URL. Written as times, a reload the next day would ask for yesterday's window, which no stored answer matches.

## Create and move

Add to dashboard on the Insights page, Copy to dashboard in a tile's menu (edit mode), Duplicate in the dashboard list's row menu and the dashboard's own, and dashboard templates on an empty dashboard.

- **`AddTiles` appends on the server**, under the dashboard's row lock: it picks the place, numbers a tile name that's taken, and refuses the 101st tile. It takes no version, since it replaces nothing, but it moves the dashboard's update time, so an editor open on that dashboard gets the conflict banner at Save instead of dropping the tile. Its answer holds only the new tiles. Sending it again adds the tiles again, so a failure with no reason from the server, which may be a lost answer, says to check the dashboard first and offers Open.
- **One list of dashboards** (`dashboards/add-to-dashboard.tsx`) for both adds. Its popup is outside `<main>`, so each host puts `data-pug-no-capture` on it. A tile follows its dashboard's range, so the toast names that range when the chart was showing another.
- **Add to dashboard sends what the tile editor would save**, through `buildInsightSpec`, not the page's own query, which leaves out the formulas and the events they hide. A trend takes the page's analysis options along. `tileViewModeFor` picks the view: a type with one renderer takes the view the server gives an agent's tile.
- **Copy to dashboard swaps the menu's items for that list in the same popup.** The menu's typeahead and arrows would take the search's keys, so the list keeps every key but Escape from it (`keepKeys`). It copies the tile as edited, saved or not, after the checks Save runs (`unsavableTile`).
- **Duplicate reads the dashboard again, then is Create and Upsert with every tile as new.** It copies what is saved, so the dashboard's own menu has it only in view mode. A new dashboard that can't be filled is deleted again (`createFilled`), by Duplicate and by New dashboard in the list alike.
- **Dashboard templates** (`dashboard-templates.ts`) are lists of tile templates, so one shows only with the tiles this project's events can fill. Starting from one is a single undo step, and names a dashboard still called Untitled dashboard.
