---
paths:
  - "src/components/charts/**"
  - "src/components/shimmering-text.tsx"
  - "src/pages/routegen/insights/charts/**"
  - "vite.config.ts"
  - "components.json"
---

# Charts

`src/components/charts/` is vendored from the `@bklit` shadcn registry (`components.json`), and `src/components/shimmering-text.tsx` comes with it, though it sits among our own files.

**Never edit a file there.** Both match upstream byte for byte, so an upgrade is one command, and the next add silently overwrites a local fix. Biome skips both, since their style is upstream's.

```sh
bunx shadcn@latest add @bklit/<component> --overwrite
```

Area, line, bar, box, violin, treemap and funnel charts render through it, each in a wrapper of ours in `insights/charts/`. We draw the pie, the sunburst, the user flow, the ranked list and the two retention tables ourselves, some with parts of it.

Only three files of bklit's Gantt chart are here: `gantt-css.ts`, `gantt-fill.tsx` and `gantt-scales.ts` in `gantt/`, which the notes timeline places and paints its marks with. Don't add the component for them: it brings 22 more files.

## Changing how a chart looks or works

Wrap it, and pass props, `className` and colours in. `useVendoredChartPrep` and `useChartMargin` (`common.ts`) hold what the wrappers share. Where a vendored file seems to need an edit, one of these has always worked:

1. **A broken import path**: put a re-export where it points.
2. **Missing behaviour**: re-provide the chart context. `ChartStableContext` is exported, and `date-labels.tsx` overrides its labels with ones in the project's reporting zone.
3. **An upstream bug with no way in**: rewrite it in the build (`vite.config.ts`), throw if the text it looks for has moved, and report it upstream. `CHART_PATCHES` there lists the live ones. Each keeps the file's line breaks, as the build gives no new source map.

**Bars by month stand at even distances, since a patch gives each bar's date a place of its own.** So a bar chart's `xScale.domain()` holds every date there, not the first and the last.

Prefer an upstream component over one of ours, and look again at every add: several workarounds went that way.

## After an add

`git diff` the whole tree, since an add reaches past its own folder.

- `src/index.css`: revert the file. The add re-pins the chart tokens, which belong to the theme, to bklit's own greys.
- `src/lib/utils.ts`: put `cn` back as an arrow function. `bun run lint` repairs the rest.
- `package.json`: remove what no vendored file imports (knip fails on it), and what the zone has stopped importing. A d3 package new to the zone needs its `@types` too.
- `src/components/charts/`: read the diff. It is a real upstream change.
- `tsconfig.app.json` excludes `ChartMarkers` and its folder's `index.ts`, which fail `tsc`. Drop the exclusion once they compile, but keep importing `markers/marker-group` directly: `ChartMarkers` groups notes by the browser's day, not the project's.

Then run the tests that see what a type check can't: `vendored-date-labels`, `vendored-tooltip-date`, `vendored-clip-id`, `reveal-first-frame`, `chart-edges`, `axis-tick-fit`, `bar-edge-overhang`, `y-domain-top`, `box-in-view`, `stack-dots` and `unfinished-bars`.

## Traps

- **An axis label is its tick's identity, so it has to be unique.** Upstream skips a tick whose text it has already drawn. That is why hour labels carry the day once the window crosses one: don't shorten them to `HH:MM`.
- **A tooltip label gets at most two space-separated parts.** Up to 60 buckets the pill drops the rest, so `Jul 22, 02:00` showed as `Jul 22,`. `asTickerLabel` (the first word, then the rest) and `asWholeTickerLabel` (a range) join a label so that it fits.
- **The box under the pointer lies over the page, not in its chart**, where a dashboard's tile would cut it. The build puts it in an element of its own (`box-layer.ts`) at the end of `<main>` or of a shared page. So it takes no style from its tile, and a test finds it in the document, not in the chart's container.
- **The shell files its children by `displayName`**, and minification mangles function names, so set it on every wrapper. `XAxis`, `YAxis`, `Grid` and `SeriesBar` stand in for upstream's. `Weekends` (`StillBands`, `OpenShade`) is drawn under the series and outside the reveal. `Band` (`GoalLines`, `TrendLines`) is what the y axis has to reach.
- **What asks where a bar is goes by `useSpacedBars`**, never by the chart's own numbers: a day's bars stand closer together than upstream draws them.
- **The y-domain's tick count is in two places**, the build patch and `Y_TICK_COUNT` (`common.ts`). Change both, or a plot no longer ends on a labelled line.
- **Label columns are sized from the font's measured widths** (`helpers.ts`). A change of face needs them measured again (`typography.md`).
- No `scale` or `zoom` above a chart on the screen: the notes layer places its hover with `getBoundingClientRect`, and a scale takes the type under 12px. Only a print has one (`shell.md`).
- **A chart placed in pixels takes `data-keeps-width`**, unless its svg has a `width`, which `lib/print-width.ts` finds by itself. Otherwise the paper cuts it off.
- The usual band lands at once, and only the line moves. `takesBand` has to hold for the chart's life, since a change of duration while the line waits or glides stops it there.
- Pass `formatValue` to the axis, never upstream's `formatLargeNumbers`, which only divides by 1,000: 1.2M reads `1200k`.
- The vendored funnel draws one funnel, so a breakdown is one small chart per split, laid out by the wrapper.
- The user flow (`sankey-chart.tsx`) is ours because upstream places columns from the links: a step whose inbound link fell past the server's 250-link cap would be drawn at the start.

## Don't bring back

- recharts, visx and `components/ui/chart.tsx`.
- Log scale and zero baseline. The vendored shell has only a linear scale. `VisualizationOptions.logScale` and `zeroBaseline` are still on the proto and may be true on old tiles, and are ignored. A funnel's times are the exception. They stand at their logarithm (`placeOfTime`) with an axis of ours, since one person who took weeks would press all the others against the edge.
