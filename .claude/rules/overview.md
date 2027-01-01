---
paths:
  - "src/pages/routegen/overview/**"
---

# Overview

It sends no `max_age`, so its answers are live (`dashboards.md` has the stored ones). The links out of a tile are in `insights.md`.

## Comparing

A stat tile compares only the part of its window that has happened (`untilNow`). Compared whole, a day picked in the calendar would read as a fall all day. The window itself keeps its end, since the server's fast path wants one no earlier than its own now.

## The usual band

The chart asks one `USUAL_RANGE` query beside its own (`usual-range.ts`), for Visitors, Sessions and Pageviews on hourly ranges of at most 25 hours. The rule is the server's, and the app draws its answer.

- **The window it sends stops at now.** A day picked in the calendar ends at 23:59:59.999, and sent as it is, it would compare today so far with whole days.
- A band is drawn only behind the line its own filters drew, laid by each hour's timestamp.
- The fill under the line stays away while a band is expected (`leavesRoom` in `traffic-chart-tile.tsx`), or it would fade in only to go again.
- The band lands at once and only the line moves (`charts.md`).

## What a click filters by

**A row that counts visits picks those visits** (`tabFilter`), so that the Sessions tile then says what the row says: Entry and a website's Sources by how they began, Exit by how they ended. Pages, places, devices and an app's campaigns are about single events. On a server from before filters by visits, and where page views have another name than `page_view`, every click is about single events.

## Tiles built on scroll

`DeferredTile` builds a tile, and so sends its queries, once the page has scrolled within 300px of it (`useNearScreen`, which dashboards use too). The map and everything under it wait in Traffic analytics, and the platform breakdown and everything under it in Product analytics.

- **The empty tile has the real one's title and size**, so nothing moves when it is built. The size is a class at the call site: change a tile's height in both places.
- A press of Tab builds every tile, since Tab only stops at controls that exist.
- It prints a line saying it isn't loaded, as any part a page holds back does.
- The crawlers' setup hint is never held back, since it asks for nothing.

## Setup snippets

Renovate bumps the SDK versions in `setup-platforms.ts`. Renaming one of those constants, or pinning another SDK, needs a change in `renovate.json` too (`deploy.md`).
