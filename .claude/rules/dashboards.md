---
paths:
  - "src/pages/routegen/dashboards/**"
  - "src/pages/shared-dashboard*"
  - "src/pages/routegen/insights/add-to-dashboard-button*"
---

# Dashboards

Number formats, analysis options, filters and the links out of a tile are in `insights.md`.

## Opening one

- **One opened from the list is drawn from the list's copy, then read again.** An answer replaces what is drawn only with a newer `update_time`, or with the same one and other tiles unreadable (`replacesCopy`): tiles saved together share a create time, so comparing whole dashboards finds changes that aren't there.
- **One opened by its address, as a reload does, is drawn from the copy this browser keeps of the last one open** (`rememberDashboard`), while the list hasn't been read. It is the board as saved, never the draft. A copy from a build that knew other fields or enum values doesn't count: it can lack a setting under the same `update_time`, and a save would then drop that setting.
- **An edit can begin before the read lands.** A newer version then starts it over when nothing is edited yet. Otherwise it ends under the conflict banner at once, since the server would refuse its save. A dashboard found deleted stays up until the edit ends, because nothing else shows its draft.
- **A read, a save or a share gives the list its newer copy** (`keepListedAtom`), or a dashboard saved and opened again shows as it was. It never adds one the list doesn't have, since a late answer would bring back a deleted dashboard.
- **A tile the server can't read** (`isUnreadableTile`) goes back as `unreadable`, so the server keeps its chart. It can't be copied, alone or with its dashboard. A release can change which tiles those are without moving `update_time`, so an edit, its undo steps and a draft take them from the latest answer (`syncUnreadable`). If that would drop a change to a chart (`losesChange`), the edit ends and the banner asks first.
- A save's answer has no `share_id` or `has_share_password`, so `upsertDashboardAtom` keeps the ones the edit began with.
- **A shared page with a password** sends the token `Unlock` gave with each `Query`. Only the server judges it: by a wrong clock the page would drop a good one and ask for the password forever. The page asks again when the token's end changes, never the token itself, since the question's key goes to the console.
- Sharing reads the dashboard again first: `Update` overwrites the name and defaults, and checks no version.
- A tile shows its own placeholder until its first answer (`pending`): a bar for a figure, a block for anything else.
- **A tile asks for its answer once the page has scrolled near it** (`useNearScreen`), and until then prints a line saying so. It is `held`, not mounted later, or it wouldn't know of a Refresh that came before and would take a stored answer. A board's filters hold one that divides by another event too, until it's known which of them that event can take (`insights.md`). Its notes are read at once all the same, since a link to a note looks for it in every tile, and a page opened by such a link holds nothing back: the note's numbers need its chart's answer. A public link has its results in hand and holds no tile back, only the tables of a large split retention (`insights.md`).
- **On a range that is too short for its weeks or months, a dashboard goes by day** (`isShortFor`), but never on the range it was saved with. A tile whose number would mean something else by day keeps its own, which `keepsGranularity` (`board-granularity.ts`) alone decides. A granularity that somebody picked holds for every tile, and only such a one is in the address.

## Stored answers

Boards and public links ask the server for stored answers with `max_age`. The Overview and the Insights page send none and stay live. The Overview draws with `DashboardInsightContent` too, so the component asks for stored answers only when a board passes it `refreshes`.

- A tile asks with 24 hours first. An old answer shows at once while the tile asks again with the age its granularity allows. If that fails, the old answer stays up with its age in view, unless it fails with not found, which a public link reads as no longer shared.
- "Updating…" is muted text, never amber: a routine refresh is no warning.
- **`OLD_AFTER_MS` in `stored-answers.ts` copies the backend's `tilecache.OldAfter`: keep the two in step.** Our midnight rule is wider than the server's: any window running to now is old from the project's midnight.
- A stored answer holds nothing after it was made, so its chart is filled only that far (`answeredRange`). Filled to the request's end, the hours since read as zeros.
- A board's own range stays out of the URL. Written as times, a reload the next day would ask for yesterday's window, which no stored answer matches.

## Comparing periods

`compareBlockedReason` (`compare-query.ts`) holds the rule: a KPI, or a line or area tile with one series of a count or sum. One dashed line can't pair with a split, and an average's grid starts at its first bucket with data, so its two windows don't line up.

- A tile whose stored setting no longer passes draws as if compare were off, and asks for nothing.
- A chart's earlier window starts on a whole bucket, because the dashed line pairs the two by position. A KPI's is only as long as what its figure counts, or a longer earlier total reads as a drop.
- So while a range picked up to today is still running, a KPI's comparison waits for the figure: a stored one counts only up to when it was made. A range that runs to now is compared whole and asked for at once, since the server keeps the period before it ready and knows it by its length.
- A public link has one result per tile, so it never shows a comparison.

## The numbers of a tile

They leave the chart 120px of height, so where they don't all fit above it, they stand beside it or as short lines (`insights/charts/fit-numbers.ts`). Their place is found before the first paint, and only another question or size changes it. So a line that can come in late under the chart has to be counted from the start (`mayLeave`), and whatever is written next to a number belongs in its width (`widthsOf`).

## Adding and copying tiles

- **`AddTiles` appends on the server**, which picks the place, numbers a name that's taken and refuses the 101st tile. It takes no version but moves the dashboard's update time, so an editor open on it gets the conflict banner. Sending it again adds the tiles again, so a failure with no reason from the server says to check the dashboard first.
- **Add to dashboard sends what the tile editor would save**, through `buildInsightSpec`. The page's own query leaves out the formulas and the events they hide.
- Copy to dashboard shows that list in the tile menu's own popup. The menu's typeahead and arrows would take the search's keys, so the list keeps every key but Escape (`MenuList`). It copies the tile as edited, after the checks Save runs (`unsavableTile`).
- Duplicate is Create and Upsert from a fresh read, so it copies what is saved, and the dashboard's own menu has it only in view mode. A new dashboard that can't be filled is deleted again (`createFilled`).
- Dashboard templates (`dashboard-templates.ts`) are lists of tile templates, so one shows only with the tiles this project's events can fill. Starting from one is a single undo step.

## Copying between projects

- **The clipboard and an exported file hold the same thing** (`copied.ts`): what a save would send, with its IDs blanked. A save never holds the share link. A tile is a dashboard of one. It passes the checks Save runs first (`unsavableTile`), since what those miss would copy and then be refused wherever it's pasted. Anything this build doesn't know in it refuses it whole, since a chart that lost a setting would look right and be wrong.
- **Only the clipboard names the project**, so pasting in the same one asks nothing. For any other, and for every file, the person picks what to use for the names this project has never sent (`names.ts`). The server lists the 1,000 busiest events and 500 properties of each kind, so a rarer name is asked about too. The values of a filter stay as they are.
- Copy to project, Copy and Export take what is on screen, unsaved edits included. Duplicate takes what is saved.
- **Copy to project creates the copy at once where the other project has every name in it**, and the person stays where they are. Where it lacks one, its Dashboards page opens with the same questions a paste asks (`arrivingAtom`), even if every name has a close match: a swapped event is never a surprise. It lists this organization's projects only, since the role in another can differ. Copy and paste reaches those. The menu has it only where there is another project.
- **Nothing may be awaited before `writeText`**: Safari lets a page write only as a key or a button is pressed. A page on plain http, localhost aside, has no clipboard to write to, so a failed copy points to Export. Pasting works there.
- **The menus say "Export as template"**, never "Export dashboard", which reads as its charts or their numbers. The file holds neither.
- **A paste is read from the `paste` event**, which asks for no permission, and before any field gets it. A new dashboard opens with its name selected, and WebKit pastes into whatever takes the focus meanwhile, so the whole text would land there.
- On the list of dashboards a paste waits for its name, so that a stray one creates nothing. On a board it goes right in, where Undo takes it back. A board being saved takes no edit, so there it waits for a press on Paste. What waits when a new dashboard is first saved goes with it to its own page (`handedOverAtom`).
- **A file is picked on an empty board, beside the templates, and nowhere else.** Few people ever import one, so it gets no button on the list. It fills the board as a template does, and brings what a paste of tiles leaves out: the name, the description and the defaults, each only where nobody has filled it in. A dashboard that was saved keeps its defaults: the server stores 30 days by day where nobody picked any.
