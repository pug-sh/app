---
paths:
  - "src/pages/routegen/replays/**"
---

# Replays

The web SDK records a session with rrweb and uploads it in chunks. A replay plays a whole session as one, however many pages it loaded: with one clock, one seek bar and one list of events.

- **Replays isn't released, so nothing in the app links to it.** We open it by its address: `/replays` goes to the last open project's. The sidebar gets its entry with the release.
- **Anyone with a project's public key can upload a recording, so nothing in one is trusted.** rrweb rebuilds the page in a frame whose sandbox runs no scripts, which only holds while `UNSAFE_replayCanvas` is off. The page's address is shown as text and never linked.
- **What a recording holds stays out of our reports.** An error can quote it, so `scrubEvent` drops the words of every error on a replay before Sentry gets it. rrweb's warnings print it, so `showWarning` is off. A few still reach the browser's console, which `scrubEvent` keeps out of a report.
- **Keep `@rrweb/replay` at the version of the SDK's `@rrweb/record`, or newer.** An older player can't draw what a newer recorder writes.
- **A stream is one page load in one tab, and rrweb can only play one at a time.** So `turns.ts` gives each its turn, and the player makes a new `Replayer` for every turn. Nothing says which of two open tabs was in front, so the replay follows the visitor: to the tab that opened last, or that they last did something in. Between two page loads nothing was recorded, so the replay goes straight on to the next.
- **A page load that can't be played is passed over**, and keeps its room on the seek bar. Only a replay with nothing else to play says that it can't be played.
- The next page load is loaded ahead and the one before is kept. All others are dropped, since the recording of a long visit is too large to hold.
- **The pages of a replay are its page loads, and the page views tracked within one**, as in an app that never loads a second page. A page load needs no page view, since a site can leave those out. The stretches of the seek bar and the buttons beside Play go by them. The arrows in the header go to another replay.
- The marks on the seek bar and the list beside the player are the session's own events. The recorder loads after the page, so what happens as the first page opens comes just before the recording and is put at 0:00. An event doesn't say which tab it came from, so what happened in one that isn't in sight is there too. Only a session's first 5,000 events are read.
- The list stands outside `Player`, which draws again at every frame, and hears from it which row is playing. It scrolls itself to that row, never with `scrollIntoView`, which would move the page as well. Its rows are drawn 50 at a time, once the list or the replay gets to them: drawing thousands at once stops the replay.
- **The player has one shape for every recording, a phone's too**: 16:9, or square in a narrow window. Nothing says how large the recorded screen was until its chunks are in, and a player that took its shape then would push the page about. A phone's page stands upright in the middle.
- Whether the list is beside the player goes by the window's width (`xl:`). A container query around the player would hold its full screen in, since an older browser places what is `fixed` inside the container.
- A goal counts as it does on the Goals page: not for the page somebody lands on, unless they had been there within the day before. Only the server can match a goal's filters, so `reached.ts` asks it. When it fails, or when no goal was reached, the page says nothing: "no goal reached" could be wrong, since what an older SDK recorded can be the rest of a visit in another session.
- The header is the person page's own, from `profiles/_header.tsx`, so a change to one is a change to both.
- Full screen is the whole document's, with the player laid over the page. Menus and tooltips are drawn at the end of `<body>`, so a player that went full screen by itself would hide them. `App.tsx` hides the rest of the app meanwhile, or Tab would go on to what the player covers.
- The player's keys (`player-keys.ts`) work wherever on the page the focus is, except in a field, a menu or a popup. On a mark of the seek bar, left and right go from mark to mark instead: full screen hides the list, so the keyboard needs the marks there. Space presses a button only if Tab went there. After a click on one it plays or pauses, or it would leave full screen instead.
- `GetRecording` doesn't say whose recording it is. A replay opened from the list has it from there (`listAtom`), and so do the buttons to the next one and the one before. Any other asks the list for the millisecond it starts in, which is the same time in both answers.
- A recording is listed about five minutes late, and deleted once it is old. How long that takes differs per org, so no text here has a number of days written into it. `GetRecordingStatus` gives the org's own (`retention_days`), but a shorter one deletes nothing for its first 30 days.
- The server leaves out a chunk it has lost, so a replay can jump. When it has lost them all, it answers with an error.
- Images, fonts and some styles are loaded from the recorded site while a replay plays. One can look bare, even a new one, where the site has changed or lets no other site load them. A self-hosted dashboard with a CSP of its own has to allow them.
- happy-dom can't rebuild a page, so the tests fake the `Replayer`, or only its rebuilding. Check a change to the player in a browser, with a recording that the SDK's own recorder made and one that is hostile.

## The list

- **A recording's summary has no name, place, device or events, so each row looks them up itself** (`visit.atoms.ts`), once it has been scrolled near. The replay it opens shares those answers. What fails to load is left out of the row, with nothing said, and asked for again on Refresh.
- **The whole row is one link to the replay.** The person's name, and whatever has a tooltip, stands above it (`z-1`), or the link would take the pointer from it. A row gets no buttons and no menu.
- The strip is the seek bar in small: a stretch per page, marks for what was done, and how far the replay was watched. It leads to the moment pointed at. It is hidden from screen readers, since the row says the rest and the player has the marks.
- **A moment is counted from the start of the visit, never of a page load**: on the player's clock, in the `?t=` of an address, and in what was watched.
- What somebody watched is kept in their browser alone, as the furthest second of each replay.
- The filters are in the address, so a list can be shared and Back returns to it. Our own analytics get no part of them (`sanitize-url.ts`). A preset goes by its name, since its dates move on.
- When only bots were recorded, the page says so but not how many: the server counts those from data centers alone, and only of this billing period.
- A replay ends with the visitor's others. Before 0.1.17 the SDK could start a new session with each page load, so what somebody did in one go can be several replays. Nothing joins those.
