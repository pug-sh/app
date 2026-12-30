---
paths:
  - "src/lib/{event-colors,bar-inks,maplibre}*"
  - "src/lib/color/**"
  - "src/theme/{data-palette,fit,floors,heat,registry,style}*"
  - "src/theme/presets/**"
  - "src/index.css"
  - "src/pages/routegen/insights/{helpers,content,formula-series}*"
  - "src/pages/routegen/insights/charts/{top-k-list,retention-*,shade-key,funnel-chart,sankey-chart}*"
  - "src/pages/routegen/overview/traffic-ranked-list*"
  - "src/pages/routegen/dashboards/insight-tile-view*"
---

# Colour

## Events and breakdowns

The groups and anchors are in `src/theme/data-palette.ts`. `src/lib/event-colors.ts` is only the lookup.

- **An event's colour comes from its name**: `getSeriesColor(name, index)`, for every mark of that event (row marker, chip, dropdown dot, stat dot, series, tooltip). Related events are grouped under one hue by hand, and an unmapped one gets a stable hash.
- **A breakdown's splits are coloured by index**: `getIndexedColor(i)`. A value means nothing by its name: every `page_view` by `$os` came out blue, and bare values collide in the fallback. `$others` takes `OTHERS_SERIES_COLOR`, never a palette slot.
- **The parts of a part are shades of its colour** (`partShade`), worked out in code for the text on them. A second level has the same shades before and after it is opened. A ring's last part takes the next colour where it would have the first one's, which lies beside it (`colourPlace`).
- **Two rows of one kind are told apart by index too** (`eventRowColors`, `trendSeriesColor`), at the event's index among those sent. Read an answer against the spec that asked for it, or a reordered row claims another's colour. A funnel's steps keep their kind's colour.
- **A ranked list draws each row as its bar**: a faint fill behind the label in `getIndexedColor(i)`, scaled to the largest ranked row. The Overview's Events list does too, since related events share a hue that a faint fill flattens into one tone. Thin bars under the labels were tried and undone.
- **Both retention tables are one hue, the primary's, in one smooth run from faint to strong.** More hues would read as categories. A shade says how close a value is to the chart's top, never which percentage it is: most shares are under 20%, and up to a fixed 100% they are all pale. All splits of a chart go by one top. The column people start in, a few people or one large order never sets it alone (`shareTop`, `shadeTop`).
- **The run is worked out in code** (`heatShadesAtom`), not mixed in CSS. The text on it turns from dark to light at another place in each theme, and near there neither of a theme's own two can be read.
- Text in a series colour goes through `seriesInk`. A theme's `data.bright` colours are for shapes only.
- A component that memoizes colours keys on `themeRevisionAtom`.
- Any data drawn with alpha takes `--chart-1`, as the map does (`dataHue` in `lib/maplibre.ts`), not `--primary`: that is a fill kept deep for white text, and washed over a dark ground it is mud.

## Fitting the palette to the canvas

`theme/fit.ts` lifts the palette's mid-tones on dark and lowers them on light, keeping the hue. Tune the bands there. Never add a hex per mode.

- **The dark lift has to be fitted to sRGB, and shallow.** Without `fitChroma` each channel is clipped on its own, which shifts the hue and still returns a valid hex, so nothing notices. Every point of lift is chroma the hue can no longer hold, blue first.
- The dark band lands a step below body ink, so data never out-shouts the type.
- The light fit clips some palette colours per channel. That is known, and kept until a visual change of its own.

## Light and dark

Colour tokens live in the Pug preset (`src/theme/presets/pug.ts`). Light is the reference, and dark is tuned against it.

- **Compare the two modes with APCA, offline, never with WCAG**, which can't tell light text on dark from dark on light. At the same WCAG ratio, dark read as washed out through five passes. (The app's own checks are WCAG 2: `themes.md`.)
- **APCA parity is the ceiling, not the target.** At parity with light, 83 Lc, dark body text glared. 62 was washed out, and about 70 was comfortable.
- **Saturation reads as heat**, whatever the brightness. Cool dark by taking out chroma as well as lightness. It is why status text is held at low chroma there: five red delta pills were the loudest thing on the page.
- A deeper ground doesn't fix weak text. Ink does.
- Size alone carries display type. A softer ink for large figures made the most important number the softest type on the page.
- **A fill and coloured text pull in opposite directions**, so they have separate tokens. `--primary` and `--destructive` stay deep enough for white button text to pass AA. `--link`, `--positive`, `--caution` and `--negative` are the ones to write in.
- Chip ink stays softer than body ink (`capToBody`). The active nav item is the exception: it is marked by ink above body and a hairline ring, not by a brighter fill.
- `--accent` stays lighter than `--popover`, since menu hovers render on popovers. `--sidebar-accent` stays below `--card`, so the active nav item never outshines the page.
- `--faint` is decorative, and below AA on its brightest ground in both modes on purpose. It breaks first, so check it against `--popover` whenever the surfaces move.
- `--border` is translucent in dark, so one token works on every surface. `--input` can't be: controls style themselves `dark:bg-input/30`, and `/30` multiplies the alpha until the fill disappears.
- Shadows don't show on a dark ground, so a tile reads by its outline (`TILE_SURFACE`).
