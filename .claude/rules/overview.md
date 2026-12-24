---
paths:
  - "src/pages/routegen/overview/**"
---

# Overview

## The usual band

The Overview's chart asks one `USUAL_RANGE` query beside its own (`overview/usual-range.ts`), for Visitors, Sessions and Pageviews on hourly ranges of at most 25 hours. The rule is the server's; the app draws its answer. The window it sends stops at now: a day picked in the calendar ends at 23:59:59.999, and sent as it is, it would compare today so far with whole days. A band is drawn only behind the line its own filters drew, laid by each hour's timestamp, and the fill under the line goes while it is there. Its hover row prints short, as the axis does.

**The band never moves; only the line does** (`takesBand` and `StillBands` in `insights/charts/area-chart.tsx`). Upstream wipes a band in with the line, glides it with the axis and morphs it from the last one, and since the line sets off later than all of that, it read as lag. `StillBands` draws it on the settled scale with no tween, under the name `Weekends`: the shell draws a child of that name under the series and outside the reveal's clip. Under a new line the axis's tween is off, and the line waits and glides for 200 ms each, not upstream's 500. That also more than halves the work of a switch, since every frame of the tween renders the whole chart. Once the line is at rest, a band that comes late lands at once too, and the line and the grid glide to its axis. The plot moves with the label column, so the column changes in the same commit (`atOnce` in `useChartMargin`), and a new `key` on the axis drops the old labels, which a narrower column would cut. Only a new width of its own, as when the sidebar folds, still glides the band: the vendored line glides there, and the two would part. `takesBand` has to hold for the chart's life: a change of duration while the line waits or glides stops it there.

**The fill under the line stays away while a band is expected** (`NO_WASH`, on `leavesRoom` in `overview/traffic-chart-tile.tsx`), or it would fade in only to go again. Where none is expected it comes back 300 ms late, for a band that comes all the same, and by `fill-opacity`: an `opacity` fade gets a layer of its own, which stayed behind as the line moved.

## The Overview's lower tiles

`DeferredTile` (`overview/deferred-tile.tsx`) builds a tile, and so sends its queries, once the page has scrolled within 300px of it, and keeps it from then on. What waits is the map and everything from there down in Traffic analytics, and the platform breakdown and everything from there down in Product analytics.

- **The empty tile has the real one's title and size**, so nothing moves when it is built and a screen reader still meets its heading. The size is a class at the call site: change a tile's height in both places.
- **A press of Tab builds every tile.** Tab only stops at controls that exist, so in a short or zoomed-in window it would pass over the ones still waiting.
- **It prints a line saying it isn't loaded**, as any part a page holds back does (see Printing).
- **The crawlers' setup hint is never held back.** It asks for nothing.
- **In tests nothing is ever on screen**, since happy-dom's `IntersectionObserver` never reports. A test of a lower tile calls `showEverything` (`src/test/on-screen.ts`). Without it, a check that something is absent passes because the whole tile is.
