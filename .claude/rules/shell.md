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

## A page as it was left

The sidebar and the project switcher open Insights, Events and Profiles as they were left in this tab (`data/kept-pages.atoms.ts`). The entry of the open page starts it afresh. On a phone, where the menu lies over the page, it only closes the menu.

- **Kept in memory only**, per account and project, since filters hold customers' data. Not in `history.state` either, which browsers write to disk.
- The sidebar's links stay bare, and the filters are looked up on the click: click capture sends a link's `href`.
- A page joins with `useKeptPage`. It keeps only what its address can't hold, in an effect after the one that writes the address.

## Printing

The page panel prints as one flowing page, through `print:` classes in `App.tsx` and the `@media print` block at the end of `src/index.css`.

- **A page with a chart is scaled to the paper as a whole**, never larger than shown, since a script gave the chart its width on the screen and nothing measures again for a print. `lib/print-width.ts` finds charts, maps and a dashboard's tiles in the box marked `data-fits-paper`. Anything else that a narrower page has no room for takes `data-keeps-width`. A wide table gets a `data-fits-paper` box of its own instead, right around it: it can be laid out anew, so it is scaled from its least width only, and its letters stay larger.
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
