---
paths:
  - "src/theme/**"
  - "src/data/theme*"
  - "src/lib/{bar-inks,tile-surface}*"
  - "src/components/live-map/{basemap,visitor-map}*"
  - "schemas/theme/**"
  - "scripts/{generate-themes,build-theme-kit}*"
  - "index.html"
---

# Themes

Colours are data. A theme is a file in format v1 (`src/theme/format.ts`). Pug is the only built-in (`src/theme/presets/pug.ts`). High contrast and colourblind-safe are modes of every theme, not themes of their own. The list in Settings and following a theme are in `appearance.md`, tuning colours in `colour.md`, fonts in `typography.md`.

## Changing Pug

1. Edit the preset, never the generated CSS.
2. Run `bun run generate:themes` and review the CSS diff. `builtin-themes.test.ts` fails while the CSS or the schema is stale.
3. **Pug stays pixel-identical unless the change is meant to retune it.** `src/theme/__fixtures__/` pins it and is never regenerated. A deliberate retune changes the preset, the expectation, `PUG_CANVAS` (`fit.ts`) and `FLOORS` (`floors.ts`) in one commit, and says so.

## What a theme leaves out

- `registry.ts` computes it from the theme's roots, with formulas measured from Pug, so Pug's own roots give Pug exactly. `validate.test.ts` sweeps partial themes across canvases in every mode and requires no warnings: keep that true when you touch a formula.
- A surface (`SURFACES` in `tokens.ts`) has to be opaque, because contrast treats a ground as solid.
- A problem inside `metadata` is a warning and drops the value, never an error, since nothing in it draws. Show `created` with `formatCreated`: `Date` reads a bare day as midnight UTC.

## Modes

- **Contrast and colour vision are personal.** They apply to whatever theme shows, and no project or reference can pin one.
- **Every theme gets both computed** (`modeInputs` in `derive.ts`), with no work from its author. A variant can hand-tune one under `modes`, and its values beat computed ones.
- Validation is WCAG 2 (`lib/color/contrast.ts`), not APCA, whose package's licence restricts use. Floors are pinned in `floors.ts` (`measureFloors` regenerates them).
- **The sidebar's page names are `sidebar-foreground` at 70%, but the checker tests it at full strength**, so a theme can pass with names too faint to read. Measure the mix when you choose that ink. Don't tighten the checker instead: a published release can't change, and one that fails stops the themes repository from publishing anything.
- In colourblind-safe, outcome events (failure and success) take Pug Colourblind's two anchors in every theme, since that pair is the one that stays apart.

## The official repository

`themes.pug.sh` is a public R2 bucket, published from a separate themes repository with `bun run deploy`. A release is one file, never edited once published.

- **The app names no theme**, so publishing one needs no change here, and no pull request or CI stands between a release and production. Cover a path that only a second release takes with a made-up list, as `theme-gallery.test.tsx` does.
- Its checks run this build's checker: `bun run build:theme-kit <dir>`, only from a deployed commit in a clean tree. A change to the format reaches the published schema when that repository rebuilds its kit and deploys.
- `kit.test.ts` runs without a DOM, so `window` or `document` at import fails there. A storage read at import doesn't, though Bun has no storage.
- CORS is the bucket's own policy, and R2 sends the header only to a request with an `Origin`: check it with `curl -H 'Origin: https://app.pug.sh'`.
- A deployment can name another repository or none (`deploy.md`). With none, the pickers fetch nothing and show no failure.

## References and project defaults

- A reference is a built-in id, an installed id (one browser only) or an `https` URL, and can end in `#light` or `#dark` to pin the mode (`reference.ts`). `pug-high-contrast` and `pug-colourblind` read as Pug, because a stored default can still name one.
- The order is the member's override for the project, the project's default, the member's own choice, then Pug. One that can't be used yet is skipped (`choice.ts`).
- A project's default is admin-only, and the backend's rules on `UpdateMetaRequest.default_theme` decide what may be stored.
- **Members' browsers fetch theme files, and the backend never does** (`remote.ts`): no cookies, no referrer, 64 KB and 10 s at most. Only a version that validates is kept, so a broken push or a dead host keeps the last good copy.

## First paint

- **`index.html` paints from `pug:theme-paint` before React. Keep it in step with `paint-cache.ts`**: `paint-script.test.ts` runs the real script.
- React leaves that paint alone until the workspace has picked its project (`workspaceSettledAtom`), or the member's own theme flashes in between.
- `migrateThemeStorage` runs before any store exists, because `getOnInit` reads storage as each atom is created. It writes the settings before it rewrites the selection, since a full quota refuses a new key.
- What caches colours keys on `themeRevisionAtom`. `resolvedThemeAtom` is only for code that really branches on light or dark: checkout, the share card, the sign-in wall.
- Sign-in pages stay Pug, in the member's contrast: the generated `.auth-surface` blocks reset every token and font.

## Style and fonts

- A theme can set how Pug draws (`style.ts`): the page frame, tiles, stat tiles, and the strength of lines, areas and bars. A setting left out draws as Pug does.
- A line under 1px is drawn at least one of the screen's own pixels wide (`onScreen` in `style.ts`), since a coarser screen can only draw it fainter. Read a theme's style through `themeStyleAtom`, never from the compiled theme.
- A theme thins the icons with `style.icons`, through lucide's provider, so an icon with a stroke of its own keeps it. A second React root that draws icons needs the provider too.
- A new tile takes `TILE_SURFACE`, never a border and ground of its own. A ranked list's row takes `barInks(bars)`.
- `data.bright` is a key of its own because older self-hosted builds read the same files. They ignore a key they don't know, but would write text in a bright `categorical`.
- **A theme names its fonts from the list that ships with Pug** (`fonts.ts`), never an address. A font nobody measured can push a figure out of its tile, and an address sends every member's browser to someone else's server. `<html>` carries their ids, and one the build doesn't know draws as Pug's. The sidebar's page names take the theme's text font instead, also when there is no id: a first paint stored by an older build has none for them.

## Live's map

- It is drawn from the theme (`components/live-map/basemap-palette.ts`). A theme can set its sea with `map-sea`. Left out, the sea is a soft blue, measured in light from `SOFT_SEA` (`theme/map.ts`), since Pug's own is no model for other themes.
- **Pug's light sea is protomaps' turquoise, `#80deea`, and exactly that colour brings the rest of protomaps' light map with it**, in any light theme that sets it. High contrast never draws that map, whose lettering is faint.
- Every other map is one table, authored for Pug's dark card. Each entry keeps its contrast against the land in both modes.
- Land (`mapLand`) is faintly green beside a blue sea only, so a pink sea never sits next to green.
