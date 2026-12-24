---
paths:
  - "src/pages/routegen/insights/**"
  - "src/pages/routegen/dashboards/insight-tile-*"
  - "src/pages/routegen/dashboards/panels/**"
  - "src/components/event-filters/**"
  - "src/lib/{granularity,query-limits,crawlers,property-values,format}*"
  - "src/hooks/use-{event-filters,filter-state,filter-query-params,global-filter-schema,include-bots}*"
---

# Insights and filters

## Insights Aggregations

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

## Tile number formats

Every value a trends tile prints goes through `formatValue(value, format, room)` (`insights/value-format.ts`): the y axis, tooltip, legend, table, pie and KPI. `format` is the tile's `VisualizationOptions.y_axis_format`, which keeps its proto name though it now covers the whole tile, and the Insights page passes none, which is Plain. `room` is `short` on the axis, the legend, the pie's centre and the map's key, `full` in the tooltip, table, KPI and a slice's label for screen readers; Plain and money print differently in the two. Plain reads `27.4K` against `27,412`, and only from 1,000 either side of zero; nearer zero it keeps two decimals in both, or two significant digits where those keep more (`302.84`, `0.004`), so a small value never reads 0 and close ticks never print alike. A percent prints to the same rule. Every format prints in `en-US`, whatever the browser's locale. A duration prints the two largest units, rounded so it carries (`59.9996s` is `1m`). Its format names the unit the values count (ms, s, min or h), since nothing in the data says: the server stores a `duration_value` property and a session's length in seconds, and an app's own property holds whatever unit the app sends. A percent names its scale the same way, 0 to 1 or 0 to 100: the server sends a session's bounce rate out of 100. A size in bytes prints in KB, MB, GB or TB of 1,000 each, and carries as Plain's K and M do (999,960 is `1M`, through `shortenBy` in `lib/format.ts`). Money has one format per currency (USD, EUR, GBP, INR, JPY), since nothing in the data names it: it prints at the currency's own decimals (`$34.58`, `¥35`), and where room is short drops a whole amount's `.00` (`$200`) and shortens like Plain from what rounds to 1,000 (`$27.4K`).

- **A tile can also fix its decimals and wrap every value in a prefix and suffix** (`decimals`, `prefix`, `suffix` on `VisualizationOptions`), read together through `tileValueFormat` into a `ValueFormat`. Decimals apply to Number, Compact, Percent and money only; Plain, durations and sizes keep their own digits, and the Format tab hides the chip for them while keeping the stored value. Unset decimals is Auto and differs from 0, so read it by presence (`tileDecimals`), never off the field. The y label column counts the affixes: a glyph outside `Y_LABEL_GLYPH_PX` counts 8px, or a full em outside ASCII.
- **The KPI's delta stays a percent change.** A ranked list and a map take the tile's format too (the list prints its value column in `full`); funnel, retention and user flow keep their own. Values printed side by side (a legend row, a table's column, the list's, the map's key) go through `formatValues`, which gives Plain one precision across them, so `36.5` never sits beside `31.98`.
- **A duration axis steps in round numbers of its values' unit**, so milliseconds read `2h 47m`, `5h 33m`: the vendored scale picks decimal ticks and takes no tick values. Round-unit steps need a data-space transform in the wrapper.
- **Compare draws on line and area tiles with one series of a count or sum.** The Data column offers it there and on KPIs, and disables Prior period on a chart with more than one event, a breakdown, or an average, minimum or maximum (`compareBlockedReason` in `dashboards/compare-query.ts`): one dashed line can't pair with a split, and an average's grid starts at its first bucket with data, so its two windows don't line up bucket for bucket. With formulas the one series is a formula: one, over every event hidden, and no breakdown. A tile whose stored setting no longer passes (a breakdown added later, a KPI turned into a line, a line into bars) draws as if compare were off, and asks for nothing. The earlier window starts on a whole bucket, as the current one does: the server counts from the exact start it's sent, and the dashed line pairs the two by position. A KPI's keeps the current window's length instead, or a longer earlier total reads as a drop. A comparison that fails says so under the chart, or under the empty state when this period recorded nothing, with Retry, as a KPI's does. A public link has one result per tile, so it never shows a comparison.

## Tile analysis options

Rolling average, running total, percent stack and goal lines (`insights/analysis.ts`) run in the browser on the answer already loaded, so none changes the query or the stored answer. They sit under Analysis in the Display tab, and in the Insights page's analysis menu.

- **The order is transform the rows, run the formulas, stack, then print**, so a 7-day conversion rate is seven days of signups over seven days of visits. `drawTrends` does the first two, and a stacked bar chart works out its own shares. The `chartData` it returns is what the chart, tooltip and table show; its `points` are the buckets' own values, which the legend and the pie add up, or a total would add averages together. A KPI reads neither, so it ignores all four.
- **A rolling average of a count or sum takes in every empty bucket the answer covers** (`coveredRange`). The axis can leave some of them out, running from the first value to the last: it does where any row is an average, a minimum or a maximum, and on a public link at its own range. A bucket still filling has no average, unless the chart draws only two, since a line needs both. The first buckets average what they have: the window can't reach before the range.
- **A stored option that can't apply stays stored and draws as if it were off**: a running total of unique users (`runningTotalBlockedReason`), or one its view can't draw. `renderChart` (`insights/content.tsx`) gives each view only what it takes, and `VIEW_ANALYSIS` keeps the rest off the controls. Of combinations, the server refuses only a rolling average with a running total.
- **A goal is typed in its values' unit, which stands beside the field** (`typedGoal`, `parseGoal`): a percent as it reads, 25 for 0.25, and a duration in what its format counts. A comma groups thousands, or else marks the decimals. A percent stack reads a goal as a share and ends at 100%, so one past that isn't drawn, and the controls say so. `GoalLines` takes the name `Band` so the vendored shell reads its two range keys and the axis reaches a goal above the peak. Lines and areas draw it under their series, bars draw it over them, and a label moves along its line to where no series runs under it.

## Insights Granularity & Time Range

The backend enforces a max time-range span per granularity (buf.validate CEL constraints on `QueryRequest` in `proto/shared/insights/v1/insights.proto`), e.g. `GRANULARITY_HOUR requires a time range of at most 14 days`. The frontend must keep granularity and time range compatible so these never reach the server.

- Single source of truth: `src/lib/granularity.ts` (mirrors the proto caps; keep them in sync). The cap map is total over `Granularity`, so a new enum member without a cap is a compile error.
- Any page with both a time-range picker and a granularity picker must use these helpers; do not re-derive or duplicate the ladder per page:
  - `granularityDisabledReason(granularity, range)`: pass as `OptionChip`'s `isOptionDisabled` so over-cap granularities render disabled with a tooltip.
  - `clampRange(range)` and `clampGranularity(granularity, range)`: call both from the time-range `onChange`: `clampRange` caps a range too wide for *any* granularity to the supported max, then `clampGranularity` keeps a still-valid pick as-is, leaves `UNSPECIFIED` ("Auto") untouched, and bumps a now-disabled pick to the **smallest/finest** granularity that still fits.
  - `autoGranularity(range)`: resolve `UNSPECIFIED` ("Auto") to a concrete value at the consumption point (including before passing a granularity down to dashboard tiles). This is the only place the auto ladder lives. Note: `autoGranularity` (coarser-biased default) and `clampGranularity` (finest-that-still-fits) deliberately use **different** ladders; they can return different granularities for the same range.
- Behavior must be identical across Insights, Overview, and Dashboard (the three current consumers): same disabled options, same clamp-to-finest-valid on range change, same `autoGranularity` resolution of "Auto".

## Filters & Query Semantics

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
  - **Coded values are stored as codes and shown as names.** `$country` (ISO alpha-2), `$continent`, `$platform`, `$locale`, `$crawler_category` and `$crawler_verified` go through `lib/property-values.ts` in the value picker, filter chips, breakdown legends, top-K rows and user-flow nodes. For the closed sets (all but `$locale`), typed text resolves to the code by code, name or alias, ignoring case and accents, because the backend matches exactly. `$locale` has no closed set: a tag is named only when canonical (ingest canonicalizes it), and the single-value input shows the tag, since a name can't be typed back into one. A value with no name renders in mono, so unresolved text never reads like a code that matched. The picker lists every country below the ones seen recently; that list copies the backend's `geo.countryCodes`, so change both together.
- **Query limits are read from the protos.** `src/lib/query-limits.ts` reads each limit from its field's buf.validate option, so no code writes a limit's number. The funnel's 20 steps is the one constant (`FUNNEL_MAX_STEPS`): it sits in a CEL rule, and a test holds it to the validator. `limitViolation` reads the same options and not the rules engine, since every tile `DashboardInsightContent` draws asks it before it runs, the Overview's charts among them. `PROPERTY_NAME` is read the same way: ingest takes a name with a space in it and no query does, so no picker offers one.
