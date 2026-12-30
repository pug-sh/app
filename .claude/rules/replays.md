---
paths:
  - "src/pages/routegen/replays/**"
---

# Replays

The web SDK records a session with rrweb and uploads it in chunks. A replay plays the page loads of one session, one after another.

- **Replays isn't released, so nothing in the app links to it.** We open it by its address: `/replays` goes to the last open project's. The sidebar gets its entry with the release.
- **Anyone with a project's public key can upload a recording, so nothing in one is trusted.** rrweb rebuilds the page in a frame whose sandbox runs no scripts, which only holds while `UNSAFE_replayCanvas` is off. The page's address is shown as text and never linked.
- **What a recording holds stays out of our reports.** An error can quote it, so `scrubEvent` drops the words of every error on a replay before Sentry gets it. rrweb's warnings print it, so `showWarning` is off. A few still reach the browser's console, which `scrubEvent` keeps out of a report.
- **Keep `@rrweb/replay` at the version of the SDK's `@rrweb/record`, or newer.** An older player can't draw what a newer recorder writes.
- A stream is one page load in one tab. Two tabs overlap in time, so their streams are never merged into one.
- The marks on the seek bar and the list beside the player are the session's own events, and `steps.ts` says which page load each belongs to. The recorder loads after the page, so what happens as a page opens comes just before its recording and is put at 0:00. An event doesn't say which tab it came from, so where two tabs overlap, each shows what happened in both. Only a session's first 5,000 events are read.
- The list stands outside `Player`, which draws again at every frame, and hears from it which row is playing. It scrolls itself to that row, never with `scrollIntoView`, which would move the page as well.
- **The player has one shape for every recording, a phone's too**: 16:9, or square in a narrow window. Nothing says how large the recorded screen was until its chunks are in, and a player that took its shape then would push the page about. A phone's page stands upright in the middle.
- Whether the list is beside the player goes by the window's width (`xl:`). A container query around the player would hold its full screen in, since an older browser places what is `fixed` inside the container.
- A goal counts as it does on the Goals page: not for the page somebody lands on, unless they had been there within the day before. Only the server can match a goal's filters, so `reached.ts` asks it. When it fails, or when no goal was reached, the page says nothing: "no goal reached" could be wrong, since the SDK can start a new session with each page load.
- The header is the person page's own, from `profiles/_header.tsx`, so a change to one is a change to both.
- Full screen is the whole document's, with the player laid over the page. Menus and tooltips are drawn at the end of `<body>`, so a player that went full screen by itself would hide them. `App.tsx` hides the rest of the app meanwhile, or Tab would go on to what the player covers.
- The player's keys (`player-keys.ts`) work wherever on the page the focus is, except in a field, a menu or a popup. On a mark of the seek bar, left and right go from mark to mark instead: full screen hides the list, so the keyboard needs the marks there. Space presses a button only if Tab went there. After a click on one it plays or pauses, or it would leave full screen instead.
- `GetRecording` doesn't say whose recording it is. The page asks the list for the millisecond it starts in, which is the same time in both answers.
- A recording is listed about five minutes late, and deleted once it is old. How long that takes differs per org, so no text here has a number of days written into it. `GetRecordingStatus` gives the org's own (`retention_days`), but a shorter one deletes nothing for its first 30 days.
- The server leaves out a chunk it has lost, so a replay can jump. When it has lost them all, it answers with an error.
- Images, fonts and some styles are loaded from the recorded site while a replay plays. One can look bare, even a new one, where the site has changed or lets no other site load them. A self-hosted dashboard with a CSP of its own has to allow them.
- happy-dom can't rebuild a page, so the tests fake the `Replayer`, or only its rebuilding. Check a change to the player in a browser, with a recording that the SDK's own recorder made and one that is hostile.
