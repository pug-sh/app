---
paths:
  - "src/pages/routegen/live/**"
  - "src/lib/{language,trans,translated-text}*"
  - "src/test/test-language.ts"
  - "tools/lint/**"
  - "lingui.config.ts"
  - ".oxlintrc.jsonc"
---

# Text and translation

## Marking text for translation

The app is only in English so far. Its text is being marked with Lingui, one folder at a time, so that it can be translated. `overrides` in `.oxlintrc.jsonc` lists the folders nobody has marked yet; anywhere else, unmarked text fails `bun run lint`.

- **How to mark it:** `<Trans>Save note</Trans>` in JSX, ``t`Save note` `` for a string, and `plural(count, { one: '# event', other: '# events' })` for a count. A constant outside a function takes ``msg`Usage` `` and is shown with `i18n._(TAB.label)`; `i18n` comes from `@/lib/language`. Import the rest straight from `@lingui/react/macro` and `@lingui/core/macro`, which the build rewrites (`vite.config.ts`, `lingui.config.ts`): one re-exported by a file of ours blanks the app. Components need no provider around them, so tests render them bare, and `useLingui()`, which needs one, crashes.
- **Never build a sentence from pieces.** Languages order words differently, so mark the whole sentence, once for each way it can read.
- **Put a value in a variable first.** ``t`Updated ${updatedAgo}` `` shows a translator `{updatedAgo}`; a call inside the text shows `{0}`.
- **Customer data gets `translate="no"`:** event names, people's names, property values.
- **A folder leaves `overrides` in the pull request that marks its text.** A new folder never joins it.
- **A string lint takes for text gets an excuse with a reason:** `// oxlint-disable-next-line lingui/no-unlocalized-strings -- a product name`. It names the rule that lint reported, which for a word like `npm` is `pug/no-bare-text`. One that is no longer needed fails too.
- **`src/theme` needs a step first:** `generate:themes` and `build:theme-kit` run it through Bun, which can't read the macros.
- **Give each page one test in the test language** (`src/test/test-language.ts`). It writes marked text in wide letters, `Ｓａｖｅ`, so `unmarkedTexts()` finds what lint can't: a small word in a constant, or a library's own text. Live's is in `live/index.page.test.tsx`.

## Page translators

Chrome's page translation, and translators like it, replace the text nodes React rendered with `<font>` elements of their own, while React keeps the originals. The next time React inserts before one (a spinner mounting before a button label) or removes one, the DOM call throws `NotFoundError` and the nearest error boundary takes over: `RouteErrorBoundary` replaces a routed page, and the root one in `main.tsx` replaces the whole app for anything outside the router (sign-in, consent, shared dashboards, the sidebar and banners). `tolerateTranslatedText` (`lib/translated-text.ts`), called in `main.tsx` before React mounts, makes `Node.prototype.insertBefore` append when its reference node isn't a child, and `removeChild` skip a node that isn't.

It is page-wide and silent, so it absorbs a browser extension's edits or a stray DOM call of our own as readily as a translator's. The cost is cosmetic, and only where something has rewritten what React rendered: a spinner after its label instead of before, and a removed piece of text left showing, one more copy each time it comes back and is translated again. Tests don't install it, so a stray DOM call of our own still throws there. `translated-text.test.tsx` installs it for itself, and its pass-through case is the only test that would notice the patch breaking ordinary calls, which would break every untranslated page.

Text updates are out of its reach. React writes changed text into the original node, which the translator has already taken off the page, so a string beside other children keeps its first translation; one that is its element's only child is set through `textContent` and does update. Give a changing value its own element, or `translate="no"` when there is nothing in it to translate: `DeltaBadge` has it, or a sign flip would put the new arrow beside the old figure.
