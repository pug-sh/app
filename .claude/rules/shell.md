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

`DocumentTitle` (`components/layout/document-title.tsx`) names the open project, its org and the section in the tab title, then Pug, separated by middle dots (for example First, Org A, Insights, Pug). The project leads because a crowded tab strip shows only about twenty characters, and two tabs in one org differ only by project; the org follows, since two orgs can hold projects of the same name. A project or org still called `default` (any case), the name signup gives both, is left out: it tells no two tabs apart, so a fresh account's tab names only the section and Pug. So is one named Pug (any case), as our own are in production, since every title already ends in Pug.

- The signed-in shell mounts it, so sign-in, the org picker, the consent page and shared dashboards say `Pug`, and it puts `Pug` back when the shell unmounts.
- It names a project only when the URL names it: `ProjectSync` keeps the previous project active while the URL's own is not found.
- A page is named after its section (`SECTION_LABELS` in `components/layout/sections.ts`, which the sidebar's links read too), never after what it shows: a profile's ID is often an end-user's email, and a title lands in browser history and sync.
- Page views don't carry it to our own analytics: `maskEvent` pins `$pageTitle` to `Pug` (see Dogfooding).

## Printing

The shell prints the page panel as one flowing page, edge to edge, through `print:` classes on `App.tsx`'s wrapper and inset (with `!`, since the inset's `peer-data` and responsive variants outrank a plain class) and the unlayered `@media print` block at the end of `src/index.css`. That block hides the sidebar by its `data-slot`, every portal through `body > :not(#root)`, and toasts by `[data-sonner-toaster]`: sonner draws them inside `#root`, fixed, so Chrome would print one on every page. It also sets `print-color-adjust: exact` so a dark theme prints dark, and `@page { margin: 0 }`.

- A control takes `print:hidden`. A part the page holds back prints a line saying what is missing, as the session page's `6 more steps not shown` does.
- The session page's Copy for AI leaves out details that could identify the visitor unless the person unticks its box, which is ticked again every time it opens. An auto property the SDKs add that could identify a visitor belongs in `IDENTIFYING` in `ai-json.ts`. With the box ticked, every address or path loses its query, custom properties' included: an SDK puts some there (a form's action, a Flutter screen's route), and Flutter sends a route, not an address, as `$url`.
- happy-dom has no print and no layout, so a print change is checked in Chrome's print preview, or with `page.pdf()`, not by tests alone. It does apply `@media` rules for its media type: `print.test.tsx` reads the block from `index.css` and checks what it hides. In Playwright, reset an `emulateMedia` with `media: null`: `page.pdf()` prints with whatever media is emulated, so after `'screen'` it prints the screen layout.

## What's new

The sidebar's What's new list (`components/changelog/`) reads the docs site's changelog feed, `https://docs.pug.sh/changelog/feed.json`. Entries are written in the docs site's `src/content/changelog/`, so publishing one needs no app change. That repo builds the feed, and its shape is a contract with every deployed dashboard: fields are added, never renamed or dropped, and `parseFeed` refuses a newer `version`.

- **Off unless the deployment opts in.** `VITE_CHANGELOG_ENABLED`, exactly `true` trimmed, turns it on, in Pug Cloud's build settings. Unset it stays off, since a self-hosted build would otherwise announce features it may not have. The air gap keeps it off even when set. `changelogUrl()` reads both beside the address in one expression, so a bundle with it off holds no address. Until a read succeeds, or when the feed lists nothing, the button isn't drawn; a failed refresh keeps the last list. Tests run with it off; a test of the button stubs it on.
- **A megaphone in the sidebar footer's last row**, before the theme switch and the sidebar toggle, opens the list and carries a dot while anything is unread. The list holds every entry the feed sends, pins first, so opening it marks nothing read that it didn't show; it keeps a mark on what was unread when it opened.
- **Read state is per browser** (`pug:changelog`: the slugs seen, the newest 100, or every one the feed lists if it lists more). Marking read adds to it rather than replacing it, so a tab holding an older list can't un-read what a newer one read. Null until the first feed with entries lands, which then counts as read, so a new member doesn't open the app to a dot over months of history. A refused storage write still reads for the session.
- **Summaries are Markdown**, rendered through `renderMarkdownHTML` (`lib/markdown.ts`, shared with markdown tiles) with links opening in a new tab. The docs feed rewrites site-relative (`/...`) links to absolute ones; any other relative link would resolve against the dashboard.
- **The mobile header's sidebar toggle carries the unread mark too** (`ChangelogUnreadMark`, from `whats-new.tsx`), since the sidebar is a closed sheet there. It is also what loads the feed on mobile, because the closed sheet doesn't mount the footer.
- The feed is read on mount and again when the tab becomes visible, at most hourly, failed reads included. A read with no entries logs one console warning naming why.
