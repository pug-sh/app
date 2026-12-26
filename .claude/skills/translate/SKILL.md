---
name: translate
description: Translate the app's text into every language it offers, and check the result. Use it after adding or rewording text, when `bun run text:check` fails, or to add a language.
---

# Translate the app

The English is in the code. Every other language has one file, `src/locales/<language>.po`, and its words and style are in `src/locales/glossary.md`. How to mark text is in `.claude/rules/translation.md`.

## New and changed texts

1. Run `bun run text:extract`. It adds each new text, with an empty `msgstr`, to every language's file, and removes the ones no longer used. A reworded text comes back empty too: `git diff src/locales` still has its old translation.
2. Read `src/locales/glossary.md`, all of its "Every language" part and the language's own.
3. For each empty `msgstr`, open the file named above it. Find out where the text shows (a button, a table head, a sentence, a name for screen readers), how much room it has, and what each `{value}` can hold.
4. Write the translation. Don't touch `msgid`, `msgctxt` or the `#` lines.
5. Run `bun run text:check` and `bun run test src/locales`.
6. Have a new agent compare each translation with its English. Give it the texts, the files they come from and `glossary.md`, but not your reasons. It reports and changes nothing. For more than about 600 texts, use several agents.
7. Fix what it is right about, and run step 5 again. Add a word to `glossary.md` if it settled one.

For a text in a tight place, look at the page in that language: Settings, Appearance, Language.

## When the English gets in the way

Change the code, not only the translation:

- **One English word with two meanings** (Share: a button, and a part of a whole) is one entry until one of them gets a `context`: `<Trans context="a part of the whole">Share</Trans>`. Leave the other as it is, or its translation is emptied. The context is for translators and never shows.
- **A word that names a column in one place and a state in another** (Connected, Updated, Created) needs a `context` too: a language without tenses, such as Chinese, has no one word for both. So does a state of two different things, such as a pending invite and a pending domain.
- **A sentence made of pieces**, or a value that is itself a word, can't be put right in the translation. Mark the whole sentence once for each way it can read.
- **A count that is printed shortened** (`1.2K sessions`) picks its plural with `countRead` (`lib/format.ts`). Otherwise 1,001 takes the singular in Russian, as 21 does, and reads «1 тыс. сессия».

## A new language

1. Add it to `locales` in `lingui.config.ts`, and to `LANGUAGES`, `LANGUAGE_FLAGS` and `PACKS` in `src/lib/languages.ts`. Its name there is in its own words. From then on, browsers set to that language open the app in it. A dev server that was already running shows it in English until it is restarted.
2. Write `src/locales/<language>.ts`, as `ru.ts` does: the words of the calendar, the emoji picker and zod come from those libraries.
3. In `index.html`, add it to the list that sets the page's language and to `FAILED`, which is what a page says when its files are missing. A test holds those words equal to the app's own.
4. Write its part of `glossary.md` first, then translate everything as above. Settle the words in its list before the rest.
5. Run the whole test suite. `label-fonts.test.ts` fails if a letter in a chart's axis labels has no measured width (Chinese, Japanese and Korean ones need none), `locales.test.ts` if a plural form is missing.
6. Go through what no test asks for: letters wider than Latin ones and typing through an input method (`translation.md`), the country names people type (`COUNTRY_ALIASES` in `src/lib/property-values.ts`), how it marks thousands and decimals, and from how many digits (`parseGoal` in `insights/analysis.ts`), letters drawn like a formula's (`insights/formula.ts`), and its code where a library has another one (the calendar, the emoji picker, the support chat, the map).
7. Open every page in it. Look for cut words, a chart's labels, an exported chart and the map's place names. The names on the Overview's small tiles have the least room at 1024px and between 1152 and 1250px, where a few are cut in English too. The tabs of Settings have to fit in 768px, Notifications among them.

A language written from right to left needs work on the layout first.
