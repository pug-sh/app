---
paths:
  - "src/pages/routegen/insights/**"
  - "src/pages/routegen/dashboards/insight-tile-*"
  - "src/pages/routegen/dashboards/panels/**"
  - "src/components/event-filters/**"
  - "src/lib/{granularity,query-limits,crawlers,property-values,format,insights-link}*"
  - "src/{components/list-link,data/bots}*"
  - "src/hooks/use-{event-filters,filter-state,filter-query-params,global-filter-schema,include-bots}*"
---

# Insights and filters

## Aggregation

- It is per event row, never global. `MEASURES` (`constants.ts`) is the one list of them. One that reads a property needs an `aggregationProperty`, whose picker offers only numeric properties (`INTEGER` and `FLOAT` in the schema's `valueType`), except for different values, which takes any. Every other aggregation clears it. Rankings and maps don't take those that are `trendsOnly`.
- **A percentile, an average without extremes, a most common value, different values, a standard deviation and an average of sessions have a number of their own over the whole range** (`rangeTotal`), never one made from the buckets: a median of medians is no median. An answer to one of the first five without it comes from a server too old to know the measure, which counted the events instead, so it isn't drawn (`lacksTotals`).
- A funnel ignores it and counts totals, and so does a retention that says who came back. Summary stats follow it rather than always showing totals.
- **In two charts the form's type isn't the query's.** Sessions is `SESSION_STATS` in the form and the address, and a trend with `session` in the query that a tile and a note keep, since a dashboard takes no `SESSION_STATS`. Weekday and hour is a view of Trends in every menu, and a type of its own in a query, an address and a tile (`askedType`). A tile's view and type change in one write, or an undo would stop between the two.
- **A sunburst is a trend that asks for `nest_breakdowns`.** Its answer has totals and no series. The view decides, and the flag goes with it in the same write (`specForView`), as the server does on every save. What is drawn goes by the flag (`drawnViewMode`), so a sunburst that can't be nested is a line. An address says it with `nb`.
- **What a funnel counted once per is read from its answer** (`same_properties`) by the chart and the CSV, never from the question. An older server drops the field and counts people, and the chart then says that the server doesn't support it (`ignoresProperty`).

## Filters

- Send `filter_groups` and `filter_groups_operator` in `QueryRequest` and `SegmentUsersRequest`, never the legacy top-level `filters`.
- Global filters offer the properties that every selected kind has, plus the profile's, or the base schema's with no kind selected. An event row's filters (`kindFilter`) offer that kind's only. Of a retention whose answer has values only the first event counts as selected, and the filters of the event it divides by offer nothing of a profile.
- A value can always be typed. Suggestions are optional.
- `in` and `not in` take many values. `contains` and `not contains` take one: the backend requires `value` there and forbids `values`. `is set` and `is not set` take none and commit at once.
- **Coded values are stored as codes and shown as names** (`lib/property-values.ts`): `$country`, `$continent`, `$platform`, `$locale` and the two `$crawler_*` ones. The backend matches exactly, so typed text is resolved to its code, whether the name is in the app's language or in English. Only `$locale` isn't, since its list is open: its name finds the suggestions, and a code has to be picked or typed. A value with no name is drawn in mono, so it never reads like a code that matched. The country list copies the backend's `geo.countryCodes`: change both together.
- **A query that reads bot-only data is sent with `include_bots`** (`readsBotOnlyData`, `specReadsBotOnlyData`), since only bot-tagged rows carry `crawler_request`, `$bot`, `$bot_reason` and `$crawler_*`. Negations don't force it: they also match every row without the property, which is mostly people. Only the user's own choice is saved, never the forced one.
- **A filter by visits is about a whole chart** (`visit-filters.ts`): it picks visits by their first or last page, and holds for everything that happened in them. The server refuses one on an event's own row, a goal, an idea or a saved event, so `visitsOf` is only given to the "+ Filter" of a whole chart, and links to those leave such a chart out.
- Only `page_view` and `screen_view` begin or end a visit, so a project that calls its page views something else is offered none.

## Events that haven't come in

- **Anybody can pick an event before it has come in**, where a page is about what will be measured: Insights, tiles, goals. `unseen` on a picker, even an empty list, turns that on. Lists of what has happened (Events, Profiles, an idea) leave it out.
- **Only the server's list of names tells that an event hasn't come in.** It holds 1,000 names and is five minutes old at most, so nobody can tell with a full list (`isUnseen`), and an answer that has the event counts for more than the list (`drawnEvents`).
- **While a page says "none yet", it asks for that event once a minute, and never in the background** (`useUnseen`). What says it elsewhere uses the same hook, or it stays there after the event is in.
- A new standard event needs a line on what it means (`standard-events.ts`), or a test fails.

## Limits and granularity

- **Limits are read from the protos** (`lib/query-limits.ts`), so no code writes one's number. The funnel's 20 steps (`FUNNEL_MAX_STEPS`) and a user flow's 10 moves (`FLOW_MAX_HOPS`) are the two constants, since CEL rules hold them.
- **The server caps the time range for each granularity**, and `lib/granularity.ts` mirrors its caps: keep the two in sync. Every page with both pickers uses these helpers, never a ladder of its own:
  - `granularityDisabledReason` as the chip's `isOptionDisabled`.
  - `clampRange`, then `clampGranularity`, when the range changes.
  - `autoGranularity` to resolve `UNSPECIFIED` ("Auto") where the value is used, before it goes down to a tile.
- `autoGranularity` leans coarse, and `clampGranularity` takes the finest that still fits. They can differ for the same range on purpose.
- **Weeks start on Monday, and on Sunday in the answers of a server from before v0.0.127.** So take the weeks from an answer's own dates where it has any (`wholeBuckets`), and never work them out beside it.

## Number formats

Every value a trends tile prints goes through `formatValue(value, format, room)` (`value-format.ts`). `room` is `short` on the axis, the legend, the pie's centre and the map's key, and `full` everywhere else.

- The format is `VisualizationOptions.y_axis_format`. It covers the whole tile, whatever its name says.
- **Nothing in the data says what a number counts, so the format names it**: a duration's unit, a percent's scale, money's currency. The server sends a session's bounce rate out of 100.
- A small value never reads 0, and ticks close together never print alike.
- Decimals, prefix and suffix are read together (`tileValueFormat`). Unset decimals mean Auto, which isn't 0, so read them by presence (`tileDecimals`).
- Values side by side (a legend row, a table's column, a list) go through `formatValues`, which gives them one precision.
- Formats print in the app's language, never the browser's locale.
- The KPI's delta stays a percent change. Funnel, retention and user flow keep formats of their own.
- A duration axis steps in round numbers of its values' unit, so milliseconds read `2h 47m`, `5h 33m`. The vendored scale takes no tick values, so rounder steps need a transform in the wrapper.

## Analysis options

Rolling average, running total, percent stack, trend line (`trend.ts`) and target lines (`analysis.ts`) run in the browser on the answer already loaded. None changes the query or the stored answer. The usual range is in the same menu, but the server works it out, so it is part of the query (`usual-range.ts`).

- **The order is transform the rows, run the formulas, stack, then print**, so a 7-day conversion rate is seven days of signups over seven days of visits.
- `drawTrends` returns `chartData`, which the chart, tooltip and table show, and `points`, the buckets' own values. The legend and the pie take a row's total where the server sent one, and otherwise add up `points`, or a total would add averages together.
- A rolling average of a count or sum takes in every empty bucket the answer covers (`coveredRange`). A bucket still filling has no average, unless the chart draws only two.
- **A trend line goes through the buckets' own values (`tablePoints`), never through an average**, which smooths away the ups and downs that tell a trend from chance. Where they hide it, the line is still drawn and the figure says "no clear trend".
- **A stored option that can't apply stays stored and draws as if it were off.** `VIEW_ANALYSIS` keeps it off the controls.
- A target is typed as it reads: 25 for 0.25 in a percent. A percent stack reads a target as a share.
- **A target line is a `GoalLine` in the code and the proto, and never a goal on screen.** A goal is something visitors do, such as signing up.

## Real or chance

- **A wrong "likely real" is worse than a missed one**, because people believe it. So whatever can't be told says "could be chance": few people, few days with a value, weeks that go the other way than the number.
- **Periods are judged by whole weeks, never by days** (`real-or-chance.ts`). Days next to each other hang together, since a sale lifts several in a row, and a test that takes each for itself calls noise "real". So the word needs two whole weeks, and hours, weeks and months get none.
- **Groups are judged against all the others together**, `$others` among them, and the more strictly the more there are. That holds only where each person is in one group, as in a funnel or a retention, which take the value of a person's first event.
- **A funnel that counts once per property has no range and no word** (`oncePer`). Both are worked out for people. One person's tries are too much alike for that, and can be in several groups.

## New and lost

- **Everybody in a bar is in one of three groups**: new (for the first time ever), back (known from before, but not in the bar before) or stayed (in the bar before too). Lost are those of the bar before who aren't in this one, so stayed and lost add up to the bar before.
- **`lost_count` is missing while a bar is still running**, and reads 0 off the message. `barsOf` asks whether it's set. That 0 is never printed, nor written to a file.
- **Its bars are a day, a week or a month.** `shortestBars` makes a day of anything shorter before the app asks, and the server does the same for a dashboard by the hour. So label by the answer's `granularity`, never by the one picked.
- It has no breakdown and no comparison yet, and never counts visitors who declined cookies. The form keeps what the chart before it had, sends none of it, and gives it back with that chart.

## User flows

- **From the start of a visit a flow counts visits, and at an event it counts people**, each of them once. No chart mixes the two. The form keeps which in `form`, and `pickedEvent` tells it of a query.
- **Between two events its two numbers are those of a funnel** with the same events, dates and time limit. The server works them out twice, so what changes in one changes in the other.
- **A node goes by `is_others` and `role`, never by its id or label.** An event can have any name.
- **Three nodes are grey, and each looks different**: other steps together are plain, a pause is hollow, more steps are striped. None is an event, so none has an event's colour.
- **An answer without a `total` is an older server's.** It has dropped `after` and `before` and counted from the start of each visit, so the chart says so instead of drawing it. A flow that was asked for from the start of a visit is drawn as it comes, without shares, and its steps have no menu.
- **The usual number of steps is sent as 0.** Written out it would be another query, which no stored answer is for.
- "(others)" leads to no people: no list can ask for it.

## Retention

- **An answer comes in one of two shapes.** Who came back in each bucket has points, within the dates of the chart. Everything else has `values`, one for each column, and counts until now: every other measure, and who came back too once a day is 24 hours or the columns are ranges. Ask `hasValues` of a query and `asksForValues` of a form.
- **Whether it adds its second event up is another question**: `totalsMeasure` of a query, `rowsMeasure` of a form. Who came back on or after a day has values, and adds nothing up.
- **An event can be filters alone**, as an assistant can save one. A retention asks for it and shows its row as Any event (`isChosen`, `askedRows`). Trends takes an Any event row with or without filters and starts with one on a fresh visit. It asks for that row as one series (`combine_kinds`). A chart saved without that field keeps a series for each kind, also in its editor and in a link to Insights (`perKind`).
- A share is a percentage, also in a table where none is over 1%.
- **Both tables and the CSV have the same names**: Came back, People, and Day, Week and so on over the rows (`rowHead`). Cohort is a word for the code.

Points:

- **The server sends no point for a bucket nobody came back in**, so a cohort's points have gaps. Place each by its `time`, never by its position. Start is the cohort's own bucket, which can come before its first point. The one 0 it sends is there, for a cohort nobody has come back from: it keeps the cohort listed, and says nothing about a bucket still running.
- `retentionBuckets` lays every such table out on one grid, up to the end of `coveredRange`, or now where that is earlier. A bucket nobody came back in reads 0% once it is over. One still running, or cut short by the range, stays blank until somebody does.
- **Splits with too many cells to draw at once wait for the page to scroll near them**, all but the first (`MAX_CELLS`, `retention-splits.tsx`). The limit is where a picture is refused too, so nothing that could be exported is held back.

Values:

- **They go by position.** One that is missing isn't over yet, or has nothing to be divided by (`hasSpend`), and is never a 0. The one 0 that is no number is for each person who did the second event, where nobody has yet (`convertedPersonCounts`): it draws as a dash. A total leaves out the cohorts too young for a column, so a sum can fall and who came back on or after a day can rise.
- **The first event chooses the people.** The filters and the breakdown of the whole chart look at that one, and the second is narrowed in its own row.
- **A filter on people doesn't reach the event a sum is divided by**, so the numbers can read too low, and the table names the filter that is missing there (`missingInSpend`). Where that event can take the same filter, Insights has a button for it, and a board's own filters go on both (`boardSpendFilters`), since the board's bar has no row for that event. Somebody's own filter there, such as a campaign spelled the ad network's way, counts as the same one.
- **A project can send what it spends as any event**, so nothing here may work for `ad_spend` alone. An event has a filter's property by the name picked for a breakdown, by its own for the same tag of an ad (`campaign`, `utm_campaign` or `$utmCampaign`), or by the same name where a project sends it itself, such as `campaign_id`, as a split has it (`nameInSpend`). The rest is left to the person. Pug's own properties say who sent an event and where, and a plain `source` can be the button somebody pressed, so it's an ad's only where the event names campaigns too.
- **It can take a filter only on a property it has**, or nothing would be left to divide by: `ad_spend` needs no property but its amount. The server lists what an event's have ever had (`useSentProperties`), pug's own properties with a count of 0. Until that list is there, a tile under a board's filters waits, its menu has no link to Insights, and Insights has no button. A public link can't ask for it, and knows only `ad_spend`'s names and the breakdowns'. Where only some of the spend has the property, the rest is left out, as it is from the rows of a table split by it.
- Where it can't take one, only a filter on the whole chart is named, and only while that event has none on a property Pug doesn't know, which can be somebody's own match for it. One on the first event, such as the page an ad leads to, can be what makes the two match, so it's named only where that event has the same property too, or names campaigns in words of its own, such as `campaign_name`. `is set` never goes on that event: spend that names no campaign can have brought people who came by any. So one on an ad's tag isn't missing from an event about ads, which is one that names campaigns.
- The server follows somebody for 48 hours, 90 days, 52 weeks or 24 months, which no proto rule says. `COLUMNS` and `HINTS` (`retention-totals.ts`) copy these: change them together.
- **A range counts its own days alone**, so lifetime value by day 7 is days 0 to 6. The form keeps its ranges while it asks who came back on or after a day, and doesn't send them (`formDays`).
- **24-hour days without ranges need a row for each day, and ranges one for each day, week or month**, or the server refuses. The page then draws days and keeps the granularity somebody picked (`rowsGranularity`), or asks for nothing where the dates are too long for days (`datesBlockedReason`). A board has one for all its tiles, but for a range too short for it (`dashboards.md`), so a tile that doesn't go with it isn't asked for, and says what to change (`boardBlockedReason`).
- **The suggested ROAS tile starts from the first visit ever.** A sign-up mostly has no `$utmCampaign`, and a later visit can have one that didn't bring the person. `ad_spend` names its campaign in a property of its own, and any other event is taken to have the breakdown's (`spendProperty`).
- **A measure is named for what it does, never for its use**: lifetime value is Sum per person, and ROAS is Sum divided by another event. The proto and the code call that event spend (`retention_spend`), and on screen it is only what a sum is divided by. It can hold anything, so a warning about currencies first asks whether both sums are money (`currenciesOf`). It belongs to nobody: all of it on the dates of a row counts, whoever did it.
- **Lifetime value and ROAS are no entries in the list of charts, not as shortcuts either.** Projects name their sign-ups and payments differently, and many have none, so people pick the events and the measure themselves. Only the two suggested tiles fill them in, where a project sends events by names pug knows. They are saved as plain retentions, so nothing can ask later whether a chart is one.

## Links out of a tile

A tile's `…` menu opens its chart in Insights, its events on Events, and its people on Profiles. The builders are in `lib/insights-link.ts`. Each returns nothing where the page it opens would count something else, and the item isn't drawn. Tiles that count sessions are the exception: a session belongs to the moment it started, so their links can differ by a few page views at either end of the dates. Events and people leave the split out, and an Overview breakdown opens with Insights' 25 values.

- **An Events or Profiles link carries the window the tile sent**, whose start is aligned to its bucket. Insights aligns the start itself.
- **Events reads its dates from the address once, as it mounts**, and writes back only dates without a preset's name.
- **See events and See people set `includeBotsAtom` as they are clicked.** The atom reads the address once per store, so `bots=1` alone works only in a new tab.
- **On Profiles, a tile's filters go on the event, traits too.** The page's own filters read a person's latest values, so `$country` there asks where they are now.
- **Everybody listed by event carries how often they did it.** Without that the server ignored the condition, so the page says so instead of listing everybody.
- **pug's notes are drawn from `details`**, as a title and rows. A kind this build doesn't know shows its `text`.
- **A link to Insights carries `state={chartEntry()}`, and a link to Events or Profiles is a `ListLink`.** Without that key, a link to the address where a page was left opens it as it was left.
- **A part of a chart leads to its events and people too**: what a click or a drag marks, a ranking's row, a country, and on the Insights page the whole chart. `partLinks` adds the part's value as a filter, which the server counts as the chart did, with the empty value as "is not set".
- **A click on none of several series, or a drag across them, leads to their events only.** Somebody can be in more than one, so the chart has no number for their people.
- **A list of people can be shorter than the chart's number.** A trend counts IDs, so somebody who looks around and then signs in is two there, and one in the list.
- **What no list can ask for has no link**: what is outside the top values, a split of sessions, and retention, which follows people from event to event. A step or a band of a user flow leads to its people by the flow's whole query (`lib/path-people.ts`). A flow from the start of a visit counts visits, so it leads nowhere. A funnel's step leads to its people by the funnel's whole query (`lib/funnel-people.ts`).
- **Charts take these links from `PartLinksContext`**, which is empty on a shared dashboard and while a dashboard is being edited.

## Links from an assistant

`/insights/open#q=...` opens the chart behind an assistant's numbers (`pages/routegen/insights/open`). pug's server packs the question, and knows nothing of Insights' address.

- **The page opens Insights only where it would ask the very same question** (`openLink`). So whatever Insights can't show, or a newer server has added, is refused instead of drawn as something close. A step that Insights takes by itself before it asks belongs in `askedAt` too, such as a line where the hours of a week don't go with a split.
- **`link-cases.json` is in pug as well**, whose tests make the same links from it (`internal/app/server/rpc/shared/insights/testdata`). Change both.
- **`bl` and `xf` in the address come only from a link**: how many values a split shows, and a start that isn't moved to the beginning of its bar. They end once somebody changes the splits, or the dates or bars. Until then Compare starts the earlier window inside a bar as well (`buildComparisonQuery`), or a cut bar would stand beside a whole one.
