---
paths:
  - "src/pages/routegen/settings/{theme-*,gallery-themes*,add-theme*,preview-strength*}"
  - "src/pages/routegen/settings/appearance/**"
  - "src/data/theme*"
---

# Appearance settings

There is one list of themes, and **every click shows**: a theme's main button changes what is on screen, and whatever a click can't show is said in the panel where it was made. A theme applied to a layer that doesn't paint saved and changed nothing, which is why the page has no target picker.

- `ThemeGallery` draws `gallery-themes.ts`'s model and owns only view state. The buttons are the host's (`ThemeActions`), and `appearance/apply.ts` decides where each one goes. The main one goes to the layer that paints: the project when it holds a theme, else your own.
- Buttons are keyed by destination, not label, so the one clicked keeps its element and the focus as its label turns to "In use". A held button is `focusableWhenDisabled`, since a plain disabled one drops focus the moment a theme is applied.
- **Key a tile by slug, never its id.** That id is a URL that changes with the track, so it would replace the focused button.
- The panel comes straight after its tile in the DOM, in a `grid-flow-row-dense` grid, which keeps it next in tab order at any column count.
- **An admin sets the project default here and nowhere else**, never to an installed theme, which lives in one browser. Each change saves at once, and while one saves, every control that writes the default is disabled.
- `selection` stays `{ light, dark }`: one choice writes the same id to both.
- Language is the one row here that reloads the page (`translation.md`).
- `ThemePreview` uses SVG attributes because happy-dom drops `oklch()` from inline styles.

## Following an official theme

- Updates offers Latest, Follow N.x or Only one release. A new pick starts on the newest major line. The current choice keeps its track, and opening a theme writes nothing.
- **`list.json` embeds only each theme's latest file, so a track that stops short of it is read first.** Going by the latest let a light-only release save with no pin, and dark members got Pug with nothing to say why.
- A pick paints at once from a file already at hand (`keepThemeFileAtom`), kept only after the choice is saved, and never over the same release or a later one.
- A read can take 10 s, so it lands only if it is still the latest and the override hasn't moved since it began.
- `FetchedThemeSync` asks quietly: a line that came and went moved the page after every pick.
