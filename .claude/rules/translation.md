---
paths:
  - "src/*.tsx"
  - "src/auth/**"
  - "src/pages/*.tsx"
  - "src/pages/routegen/**"
  - "src/components/*.tsx"
  - "src/components/{billing,changelog,emoji-picker,event-cards,event-filters,layout,live-map}/**"
  - "src/{data,hooks,lib,network,theme}/**"
  - "src/locales/**"
  - "src/test/{sentence,speak,test-language}.ts"
  - "tools/lint/**"
  - "scripts/lingui-macros.ts"
  - "lingui.config.ts"
  - ".oxlintrc.jsonc"
---

# Text and translation

The app is in English and in Russian, which is a beta until a native speaker has read it. All its text is marked for Lingui. Unmarked text fails `bun run lint`, and so CI, in a new file too. Only vendored code is ignored.

**After adding or rewording text, run `bun run text:extract` and translate what it adds** (the `translate` skill). CI runs `bun run text:check`, which fails while any language lacks a text.

- In JSX: `<Trans>Save note</Trans>`. A string: ``t`Save note` ``. A count: `plural(count, { one: '# event', other: '# events' })`. A constant outside a function: ``msg`Usage` ``, shown with `i18n._(TAB.label)`, where `i18n` comes from `@/lib/language`.
- **Import the macros straight from `@lingui/react/macro` and `@lingui/core/macro`.** One re-exported by a file of ours blanks the app.
- No provider is needed, so tests render components bare. `useLingui()` needs one, and crashes.
- **Never build a sentence from pieces.** Languages order words differently, so mark the whole sentence, once for each way it can read.
- Put a value in a variable first: ``t`Updated ${updatedAgo}` `` shows a translator `{updatedAgo}`, and a call inside the text shows `{0}`.
- **An English word with two meanings gets a `context` in each place**, or every language has to say both with one word: `<Trans context="a part of the whole">Share</Trans>`. Nobody sees the context.
- A count that prints shortened picks its plural with `countRead` (`lib/format.ts`): 1,001 prints as `1K`, which isn't one of anything.
- **An error only we see stays in English**, so that Sentry's reports don't split by language. What the person reads instead is a text of its own, as `ExportRefused` keeps apart in `lib/capture-chart.ts`.
- **Format a date, a number, a percentage or a country's name with `lib/intl.ts`**, which follows the app's language. `Intl` or `toLocaleString` written in place doesn't, so lint reports it (`pug/format-in-one-place`).
- Customer data gets `translate="no"`: event names, people, property values. A sentence around such a name is in several text nodes, so a test finds it with `sentence` (`src/test/sentence.ts`), and a flex container needs a `<span>` around it, or its gap parts the words.
- A string lint wrongly takes for text gets an excuse with a reason: `// oxlint-disable-next-line lingui/no-unlocalized-strings -- a product name`. Name the rule lint reported, which for a word like `npm` is `pug/no-bare-text`.
- **Bun can't read the macros by itself.** `generate:themes` and `build:theme-kit` run `src/theme` through Bun with the plugin in `scripts/lingui-macros.ts`. Without it both stop, asking for `babel-plugin-macros`.
- A date range's `label` is its preset's id in query keys, so it stays in English. Show it with `presetName`.
- Names for screen readers inside `components/ui`, such as "Toggle Sidebar", stay in English, since nothing there is edited. Name the control where it is used instead. So do the ones a library gives no say in, such as a dashboard tile's resize handle.
- Give each page one test in the test language (`src/test/test-language.ts`), as `live/index.page.test.tsx` does. It finds what lint can't: a small word in a constant, or a library's own text. A test of what a real language does calls `speak('ru')` (`src/test/speak.ts`).

## The language someone sees

- It is chosen in Appearance or on the sign-in page and kept in the browser (`lib/languages.ts`). Choosing one reloads the page, or half of it could stay in the old language. Nothing switches by itself while a language is a beta.
- `main.tsx` waits for the language's file before it draws, and English has none. **A file that doesn't load leaves the page in English.** The menu shows the language the page is in, so choosing the other one again tries again.
- `src/locales/<language>.ts` also holds what libraries say: the calendar, the emoji picker and zod.
- `index.html` names the page's language before the first paint, or a browser would offer to translate Russian into Russian. It also says that the page's files are missing, in words of its own that a test holds equal to the app's.
- What the server writes stays in English: emails, and an error or a note of a kind this build has no words for.

## Page translators

Chrome's page translation replaces the text nodes React rendered, and React's next insert or removal there throws. `tolerateTranslatedText` (`lib/translated-text.ts`), called before React mounts, makes those two calls tolerant.

- It is page-wide and silent, so it hides a stray DOM call of our own as well. Tests don't install it, so one still throws there.
- Changed text beside other children keeps its first translation, and so does a value in a `<Trans>`, even one alone in its element. Give text that changes an element of its own, written with `t` or `plural()`, or `translate="no"` when there is nothing in it to translate, as `DeltaBadge` has.
- `onPageTranslated` counts a page that a browser translates, by its new language (`page_translated`), to help choose the languages to offer next. Browsers mark such a page each in their own way or not at all, so it watches one hidden word of ours change. The word is clipped, since Firefox leaves text alone that has no size or no opacity.
