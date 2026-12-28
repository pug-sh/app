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
- `GetRecording` doesn't say whose recording it is. The page asks the list for the millisecond it starts in, which is the same time in both answers.
- A recording is listed about five minutes late, and deleted once it is old. How long that takes differs per org, so no text here has a number of days written into it. `GetRecordingStatus` gives the org's own (`retention_days`), but a shorter one deletes nothing for its first 30 days.
- The server leaves out a chunk it has lost, so a replay can jump. When it has lost them all, it answers with an error.
- Images, fonts and some styles are loaded from the recorded site while a replay plays. One can look bare, even a new one, where the site has changed or lets no other site load them. A self-hosted dashboard with a CSP of its own has to allow them.
- happy-dom can't rebuild a page, so the tests fake the `Replayer`, or only its rebuilding. Check a change to the player in a browser, with a recording that the SDK's own recorder made and one that is hostile.
