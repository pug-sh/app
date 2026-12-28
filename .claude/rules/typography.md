---
paths:
  - "src/index.css"
  - "src/theme/{fonts,css}*"
  - "public/typefaces/**"
  - "src/lib/{capture-chart,font-faces}*"
  - "src/pages/routegen/insights/charts/{helpers,label-fonts}*"
---

# Type

Pug is drawn in Inter, with Geist Mono for code. Both are Fontsource packages, bundled through the generated `theme-fonts.css`. `public/typefaces/` holds only their notice.

- **400 for everything read, 500 for labels and controls** (`font-medium`: table heads, buttons, section captions, chips). Size, ink and tracking make a heading: weight that reads as emphasis at 14px reads as heft at 24px. Don't use `font-semibold` or `font-bold`.
- **`@layer base` enforces it.** `h1` to `h3`, `.text-xl` to `.text-5xl` and markdown headings take `--title-font` and `--title-weight`. Utilities beat that layer, so a weight class on one of them opts out of the theme's titles. A KPI tile's name does so on purpose: it is a label, and a heading only for screen readers.
- A big figure at a size of its own, such as a stat tile's, is out of that layer's reach and takes `font-title`.
- Pinning `--font-weight-medium` to 400 was tried and undone. Table heads and section captions lose all that sets them apart from body text.
- Large type is tracked in only slightly. More, and an airy face stops being one.
- `tabular-nums` goes on every column of numbers and every value that updates live.

## Changing the face, or adding one a theme can name

1. Compare candidates at one cap height, not one px size, or a face that draws small wins by cheating. `await document.fonts.load(...)` each first: canvas falls back silently for a face that hasn't loaded, and every row comes back the same.
2. Check the numerals. `tabular-nums` has to give one width, and `0` and `O`, `1` and `I` have to be told apart.
3. For a font a theme can name: its Fontsource package, a line in `TEXT_FONTS` or `CODE_FONTS` (`theme/fonts.ts`), its copyright in `public/typefaces/NOTICE.md`, then `bun run generate:themes`. A package that also holds letters drawn for each size needs its file picked in `FONT_FILES` (`theme/css.ts`). A title can be lighter than every font goes: `LIGHTEST` (`theme/fonts.ts`) names the fonts that stop at 300.
4. Measure `AXIS_LABEL_PX_PER_CHAR` and `Y_LABEL_GLYPH_PX` (`insights/charts/helpers.ts`) again. The first is the widest realistic label, never the average. The second has to stay above both hinted and unhinted widths, or a y label is clipped. `fonts.test.ts` and `label-fonts.test.ts` measure the packages' own files, so an update that changes a width fails there. So does a language whose axis labels use a letter that hasn't been measured, unless it is a wide one (`lib/wide-letters.ts`), which counts as 12px.

An exported picture can't see the page's `@font-face`, so `lib/font-faces.ts` copies in the rules the chart's letters need. It names no font, so a new one needs nothing there.
