# Twemoji

Every SVG in this directory and in `flags/` is a Twemoji graphic, from the maintained fork at
https://github.com/jdecked/twemoji: release v17.0.3, commit `b6b55fef1e8636b540a6d016a4729ca8cdf2e60b`.

**Licence:** the graphics are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Copyright
2014-2021 Twitter, and 2022-present Jason Sofonia and Justine De Caires, as the project's LICENSE gives it.

**Changes:** none to any graphic. `1f441-fe0f-200d-1f5e8-fe0f.svg` is a copy of `1f441-200d-1f5e8.svg`, eye in speech
bubble. Twemoji keeps U+FE0F in the file name of every emoji that holds a zero-width joiner but this one, and the copy
lets the app find every file by one rule.

Don't add, rename or edit a file here by hand. `bun run sync:twemoji` (`scripts/sync-twemoji.ts`) writes them all, and
`src/lib/twemoji-manifest.txt` with them. Moving to a new release means a new tag and commit in that script.
