---
paths:
  - "src/App.tsx"
  - "src/index.css"
  - "src/components/layout/**"
  - "src/components/changelog/**"
  - "src/pages/routegen/profiles/**/sessions/**"
---

# The shell

## Tab title

`DocumentTitle` names the open project, its org, the section, then Pug. The project comes first because a crowded tab strip shows about twenty characters. A project or org called `default` or Pug is left out.

- **A page is named after its section** (`SECTION_LABELS`), never after what it shows. A profile's ID is often an end-user's email, and a title lands in browser history and sync.
- Sign-in, the org picker, the consent page and shared dashboards say `Pug`.

## Printing

The page panel prints as one flowing page, through `print:` classes in `App.tsx` and the `@media print` block at the end of `src/index.css`.

- A control takes `print:hidden`. A part the page holds back prints a line saying what is missing.
- Check a change in Chrome's print preview or with `page.pdf()`. In Playwright, reset an `emulateMedia` with `media: null`, since `page.pdf()` prints with whatever media is emulated.

## Copying a session for an AI

Copy for AI leaves out what could identify the visitor unless the person unticks its box, which is ticked again every time it opens. An auto property the SDKs add that could identify someone belongs in `IDENTIFYING` (`ai-json.ts`).

## What's new

The list reads `https://docs.pug.sh/changelog/feed.json`. Entries are written in the docs repository (`src/content/changelog/`), so publishing one needs no change here.

- **The feed's shape is a contract with every deployed dashboard.** Fields are added, never renamed or dropped, and `parseFeed` refuses a newer `version`.
- It is off unless `VITE_CHANGELOG_ENABLED` is exactly `true`, since a self-hosted build would announce features it may not have. The air gap keeps it off.
- What was read is kept per browser and only ever added to, so a tab with an older list can't undo what a newer one read.
- Summaries are Markdown, and the feed makes only links that start with `/` absolute. Any other relative link would resolve against the dashboard.
