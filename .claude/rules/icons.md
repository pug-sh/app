---
paths:
  - "src/lib/{brand-icon,twemoji}*"
  - "src/components/{brand-icon,platform-label,twemoji-,country-flag}*"
  - "src/components/emoji-picker/**"
  - "public/brands/**"
  - "public/sdk/**"
  - "public/twemoji/**"
  - "src/pages/routegen/dashboards/tile-icons.ts"
---

# Icons and emoji

## Browser, OS and device marks

They are self-hosted in `public/brands/`, with no icon package. `src/lib/brand-icons.ts` turns `$browser`, `$os` and `$device` into a brand's name. "Platform" is something else here: the SDK a snippet is for (`setup-platforms.ts`).

To add one: a file named after its key in `public/brands/`, an entry in `src/lib/brand-icon-assets.ts`, and its source and licence in `public/brands/NOTICE.md`. `brand-icon-assets.test.ts` is the only check on the path, for `public/sdk/` too: a wrong one 404s silently behind `aria-hidden`.

- **Read the licence of the icon, not of the set.** Simple Icons is CC0 as a project, but each icon has a `license` field of its own (Debian's is CC-BY-SA, Android's CC-BY). Wikimedia Commons is worse: its Ubuntu logo is GPL. Copyleft on a bundled file is what to avoid. Prefer public domain, then attribution only.
- A Simple Icons path has no `fill`, so an `<img>` draws it black until you add the brand's colour.
- Check a mark on light and on the dark `--sidebar`, the darkest surface. Keep its own colours if you can: the full-colour Tux reads better on both than any tint.
- [browser-logos](https://github.com/alrra/browser-logos) is the best browser set, but only some of it is SVG. Its Safari is an app icon with a pale plate, so use the flat mark.

### Matching a name

- **The order in `resolveBrowserIcon` matters. Don't sort it.** A raw UA names the derivative beside Chrome and Safari (`Chrome/120 ... Safari/537.36 OPR/106`), so every specific brand sits above the generic `chrome` and `safari` pair. In-app browsers come first and `android` last. `brand-icons.test.ts` pins the order with raw UAs, which is what a clean name can't do.
- **Some tokens are narrower than the brand on purpose**, because a UA also names the handset, the build and other apps: `samsung internet`, `edg/`, `opr/`, Messenger's tags, a word-anchored `ios` (KaiOS contains it), the full `chrome os`. A test says what each wider one would catch.
- **An unknown browser is a globe, never Chrome.** `$browser` is an open set, so that branch is routine. A named browser owns the icon: only a row that names none shows its OS mark.
- **A bot is marked in two places.** Its unknown glyph is a robot, and `PlatformTooltip` says Automated, the only sign on a datacenter Chrome, which keeps its real mark.
- Known gaps: raw Yandex and Coc Coc UAs fall through to Chrome until their tokens are added. On Android the SDK's client hints can name the WebView rather than the app, which only the SDK or the backend can fix.
- **"Safari 60.5" on Linux is GNOME Web, and not our bug.** WebKitGTK sends that version on purpose.

## Emoji

Every emoji is Twemoji, self-hosted in `public/twemoji/`: never a native character in JSX, never a CDN.

- **Leo keeps the files** (`leo twemoji`, in pug-sh/leo) and opens a pull request when Twemoji releases, or a `Twemoji sync failed` issue when it refuses one. Never add, rename or edit a file by hand, since its next run undoes it. The rule that puts flags in a folder of their own is in both repos: change it in both.
- **Before merging one, deploy the backend's copy of the list** (`internal/core/annotations/twemoji.txt` in pug). The server refuses an emoji its copy lacks. The picker offers a new one once `emojibase-data` has it too.
- Find a file through `twemojiSrc()` (`src/lib/twemoji.ts`): a wrong name 404s silently.
- `TwemojiIcon` draws a tile's icon, `TwemojiImg` one emoji, `TwemojiText` a text that may hold some, `CountryFlag` a flag. `EmojiButton` lets someone pick one.
- An emoji from the server can be newer than this build. Check `TWEMOJI_STEMS` and fall back, as `noteEmoji` does.
- A tile's icon holds 8 code points, so `tileIcon` drops the skin tones of the few that run past it.
