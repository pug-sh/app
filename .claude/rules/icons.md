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

## Emoji: Twemoji only

All emoji shown in the UI must use [Twemoji](https://github.com/jdecked/twemoji) (the maintained fork of Twitter's), self-hosted under `public/twemoji/`. Do not render native Unicode emoji in JSX and do not load Twemoji from a CDN.

- **The set:** Leo (`leo twemoji`, in pug-sh/leo) keeps `public/twemoji/` at Twemoji's newest release, with `src/lib/twemoji-manifest.txt`, the stem of each emoji that has a file. It checks every Monday and opens a `Sync Twemoji to <version>` pull request when a picture differs. Never add, rename or edit a file there by hand: Leo's next run opens a pull request to undo it. `public/twemoji/NOTICE.md` names the release and commit, and carries the CC BY 4.0 credit.
- **File names:** resolve every file through `twemojiSrc()` in `src/lib/twemoji.ts`. `twemojiStem` follows Twemoji's rule (code points in lowercase hex joined by `-`, U+FE0F dropped unless the emoji holds a zero-width joiner), and `twemojiPath` puts country flags, exactly two regional indicators, under `flags/`. A mis-named file 404s silently, since the `<img>` is `aria-hidden`; `src/lib/twemoji-manifest.test.ts` checks every stem against its file. Leo has the folder rule too, and the second copy of eye in speech bubble that `NOTICE.md` explains (`internal/twemoji`), so change either in both repos.
- **Tile icons:** `TwemojiIcon` (`src/components/twemoji-icon.tsx`); the editable palette is `TILE_ICON_EMOJIS` in `src/lib/twemoji.ts`, written as `\u{...}` escapes (wrapped with a "no icon" entry in `src/pages/routegen/dashboards/tile-icons.ts`). The cell after the palette opens `EmojiPopover` for any other emoji. The icon field holds 8 code points, so `tileIcon` drops the skin tones of the few that run past it (a couple's kiss).
- **Country flags:** `CountryFlag` / `LocationLabel` (`src/components/country-flag.tsx`), resolved via `twemojiFlagSrc()` in `src/lib/twemoji.ts`.
- **Emoji people write or pick:** `TwemojiImg` draws one and `TwemojiText` a text that may hold some (`src/components/twemoji-img.tsx`). The emoji is the image's alt text, so a screen reader says it and a copy of the text keeps it. `EmojiButton` (`src/components/emoji-picker/`) lets someone pick one, with the names in `emojibase-data`. An emoji from the server can be newer than this build, so check `TWEMOJI_STEMS` and fall back, as `noteEmoji` does.
- **Upgrading:** merge Leo's pull request. When Leo refuses a release, such as one with an SVG that does more than draw, it opens a `Twemoji sync failed` issue here instead. The server refuses an emoji its own copy of the manifest lacks (`internal/core/annotations/twemoji.txt` in pug), so merge and deploy that copy's update first. The picker offers a new emoji once `emojibase-data` has it too.

Filter operator symbols (`=`, the not-equal sign, the check mark, etc.) are typography, not Twemoji; leave those as plain text unless explicitly moving them to the emoji system.

## Brand icons: self-hosted, no icon dependency

Browser, OS and device marks on profiles and events. **The `devicon` package is gone**: it covered
four browsers, shipped the *retired* Firefox logo (which we were already overriding), and its
`linux-original` was a 194KB gradient-mesh Tux being painted into a 16px box, five times the weight
of every other icon combined. Everything is self-hosted now.

- **Assets:** `public/brands/` (browser/OS), mapped in `src/lib/brand-icon-assets.ts`. That object
  is the source of truth for both the names and the paths (`BrandIconName = keyof typeof
  BRAND_ICON_ASSETS`), so the two cannot drift and adding a brand is one entry. It does **not**
  prove a path resolves: `public/` is copied verbatim and never enters the module graph, so a typo
  or a renamed file is an `<img>` that 404s silently behind `aria-hidden` and still clears `tsc`,
  `vite build`, `knip` and `biome`. **`brand-icon-assets.test.ts` is that check**: it walks both
  directions (every mapped path exists, case-exact; no orphan files), requires each brand file to be
  named after its key, so two swapped paths fail, and requires a fill in every SVG. It covers
  `public/sdk/` too, whose language/framework marks are plain literals on `Platform.icon` in
  `setup-platforms.ts` with no type guarantee of their own.
- **Mapping:** `src/lib/brand-icons.ts`: string heuristics over the `$browser`, `$os`, `$device`
  auto-properties.
- **Components:** `BrandIcon` / `UnknownBrowserIcon` / `BotBrowserIcon` (`src/components/brand-icon.tsx`),
  `BrowserLabel` / `OsLabel` / `DeviceLabel` / `PlatformLabel` (`src/components/platform-label.tsx`).
- Named **brand**, not platform: `Platform` already means two different things here: the SDK target
  in `setup-platforms.ts` (web/script/node/flutter) and browser+OS+device in `platform-label.tsx`.

**`$browser` is an open set, so the table can never be finished.** It is whatever the browser
declares in `navigator.userAgentData.brands` (`sdk-web/src/parsers.ts`), or a ua-parser family
normalized by the backend (`internal/useragent/normalize.go`), normally a clean name like
`"Google Chrome"` or `"Brave"`, though the resolver keeps raw-UA tokens as a backstop. An unlisted browser falls through to `null`, not to Chrome. Anything
unmatched renders `UnknownBrowserIcon`, a neutral globe; that branch is reached routinely and is
the point. On a row flagged `bot` the same slot takes `BotBrowserIcon` instead.

**A bot is marked in two places, and only one of them is the icon.** `PlatformLabel` /
`PlatformStackLabel` / `PlatformTooltip` take a `bot` prop that swaps the *unknown* glyph for a
robot, so a **recognised** browser keeps its real mark, which matters because half of bot detection
is ASN-based and tags an ordinary `Google Chrome` from a datacenter range (`HeadlessChrome` resolves
to the Chrome mark too). Those rows say nothing in the icon slot, so `PlatformTooltip` also prints a
plain **Automated** item: that is the only signal a datacenter Chrome carries, and the only one a
screen reader reaches. Per-event the flag is `botOf()` (`lib/auto-properties.ts`, reading `$bot`,
present only on tagged rows); per-profile it is `activity.bot`, which is true only when *every*
counted event was tagged.

**A named browser owns the icon slot outright, so the neutral glyph is not a last resort.** The single-icon
labels (`PlatformLabel`, `PlatformStackLabel`) read the OS mark *only* when no browser is named;
they used to chain `resolveBrowserIcon(browser) ?? resolveOsIcon(os)`, which quietly handed an
unrecognised browser the OS glyph and never reached the globe, so an Epiphany row on Linux drew Tux. An
OS-only row still gets its OS mark; what it never gets is the globe, which would claim a browser the
row doesn't name. That also means an OS-only row shows no bot glyph, bot or not. Guarded by
`platform-label.test.tsx`, which pins the glyph by lucide's `lucide-*` class rather than by "an svg
rendered": the slot now has two possible glyphs, and asserting mere presence let an inverted ternary
pass green.

**Ordering in `resolveBrowserIcon` is load-bearing; do not alphabetise it.** The `edg/`, `crios`,
`fxios`, `opr/`, `ucweb` and `samsungbrowser` tokens exist for a raw UA reaching us unnormalized, and
a raw UA names the derivative *alongside* Chrome and Safari: `Chrome/120 ... Safari/537.36 OPR/106`.
So **every branch that names a specific brand has to sit above the generic `chrome`/`safari` pair**,
or its raw-UA token is unreachable: Opera, UC and Samsung Internet each drew Chrome, and Firefox iOS
drew Safari, for exactly that reason. `chrome` above `safari` is the same rule, since every Chromium
UA ends in `Safari`. Clean family names cannot catch a reorder, which is why `brand-icons.test.ts`
pins the whole order with raw UA strings.

Some tokens are deliberately narrower than the brand name, because a raw UA also names the handset,
the build and other apps, and each would misfire if widened. Each is pinned by its own test:

- `samsung` is matched as `samsung internet`/`samsungbrowser`: a plain Chrome UA carries the handset
  (`SAMSUNG SM-S918B`), and from above the `chrome` branch a bare `samsung` turns Chrome-on-a-Galaxy
  into Samsung Internet.
- Edge's and Opera's UA tokens keep their slash (`edg/`, `opr/`), and Edge's family name is matched
  from the start of the string: `motorola edge 40` is a handset, and `OPR6.170623.012` an Android 8
  build ID.
- Messenger is matched only on Meta's own tags (`fban/messenger`, `fb_iab/messenger`) and its family
  name: every WeChat UA carries `MicroMessenger`.
- Facebook's family name is matched whole (`^facebook\b`): Meta's crawlers carry the word too
  (`FacebookBot`, a `facebook.com` URL in their raw UAs), and falling through keeps a bot row's robot.
- `uc` is two letters that sit inside `DuckDuckGo`, kept right by both the multi-token guard *and*
  DuckDuckGo's earlier branch.

Known gap, same shape but not an ordering fix: Yandex and Coc Coc match only their clean family
names, so their raw UAs (`YaBrowser/...`, `coc_coc_browser/...`) still fall through to Chrome. Closing
it means adding those tokens, not moving the branches.

`android` stays **last** for the opposite reason: a Chrome-on-Android UA names the platform in the
same string, so from higher up it would claim every Android row.

**In-app browsers sit first.** The backend's parse names one after its app (`Instagram`, `Facebook`,
`Facebook Messenger`), and its raw UA names the engine too. Messenger stays above Facebook: both its
family and its raw `FBAN`/`FB_IAB` tags contain Facebook's tokens. On Android the SDK's client hints
can win instead and name the WebView (`Android WebView`, the Android mark), not the app, so an app's
traffic can read both ways; the dashboard never sees the UA, so only the SDK or the backend can fix that.

Two substring traps, both guarded by tests in `brand-icons.test.ts`:

- **`'ios'` must stay word-anchored.** `"kaios".includes("ios")` is true, so KaiOS (a Firefox OS
  descendant with no Apple lineage) drew the Apple glyph. The other tokens *in that function* stay
  unanchored because they also run against `$device` model strings, where a trailing `\b` would
  reject `"iPhone15,3"`; `APPLE_DESKTOP_MODEL` and `ANDROID_BRAND_MODEL` further down are anchored,
  for the opposite reason. **`isMobileOS` (`lib/format.ts`) still matches `ios` unanchored, and
  should**: KaiOS *is* mobile, and anchoring it would label a feature phone "Desktop". The fix
  belongs in `resolveDeviceIcon`, which must not read "mobile and not Apple" as Android; a named OS
  it has no glyph for stays iconless.
- **ChromeOS matches on the full `"chrome os"`, never a bare `chrome`**: that would also swallow the
  four `Chromecast *` OS families. It reuses the Chrome mark deliberately: ChromeOS has no square
  logo of its own. Every Linux distro resolves to Tux; the backend collapses those families anyway.

**Licensing is the real constraint when adding an icon, and it is not the source's headline
licence.** Simple Icons is CC0 *as a project* but says outright that its icons are not: the per-icon
`license` field in its `data/simple-icons.json` is the thing to read, and it turned up CC-BY-SA-3.0
on Debian and CC-BY-3.0 on Android. Wikimedia Commons is worse: its Ubuntu logo is GPLv3, its Debian
CC-BY-SA, and the obvious Tux hit is GPLv2. **Copyleft on a bundled asset is the thing to avoid**;
prefer public domain, then attribution-only, and record every source in `public/brands/NOTICE.md`
(served, because CC-BY attribution should be discoverable). The Debian/Ubuntu/Fedora glyphs were
dropped for exactly this reason: they were unreachable code carrying real obligations.

Practical sourcing notes:

- [browser-logos](https://github.com/alrra/browser-logos) is the best browser set, but only some entries ship SVG (Samsung Internet and UC
  do; Yandex, Tor, Silk and Opera Mini are PNG-only). Its Safari is the macOS *app icon*, with a
  gradient background plate that reads as a light tile on the dark canvas; use the flat mark.
- **A Simple Icons path has no `fill`.** It inherits `currentColor`, which an `<img>` cannot provide,
  so it renders solid black unless you inject the brand hex.
- **Tint for both canvases, and don't trade away the identity to get there.** Linux's published
  `#FCC624` is illegible on light, but a flat gold Tux is also just wrong, since Tux is
  black/white/yellow. The authentic full-colour Larry Ewing Tux reads *better* than any flat tint on
  both, including the deepest dark surface, because the white belly carries the silhouette. Its 31
  `<filter>` elements were stripped: blur and shading passes invisible at 16px but recomputed on
  every paint, in tables that render hundreds of rows.
- **Verify against the dark surface ladder, not one flat canvas**: a dark glyph fails on `--sidebar`
  (`0.158`), not on the average surface.

**GNOME Web reports as `Safari 60.5` on Linux, and that is not our bug.** Epiphany returns
WebKitGTK's default UA verbatim (`ephy_user_agent_get()`, no application name), and WebKitGTK builds
a Safari UA on purpose for site compatibility, hardcoding an inflated `Version/60.5` to dodge sites
that discriminate against older Safari. ua-parser *has* Epiphany rules; they never fire because no
`Epiphany/` token is sent. Real Safari is at ~18 to 26, so **a "Safari 60.5" row on Linux is
WebKitGTK**, distinguishable in the data, just not by name. Fixing it belongs in the backend's UA
parser, if anywhere.

Section divider header pattern:

```tsx
<div className='flex items-center gap-2 mb-2'>
  <span className='text-xs font-medium text-muted-foreground uppercase tracking-wider'>Section Title</span>
  <div className='flex-1 h-px bg-border' />
  <span className='text-xs text-muted-foreground'>count</span>
</div>
```

Tables use plain `<table>` elements (not the Table component), with:

- Headers: `text-xs font-medium text-muted-foreground uppercase tracking-wider`
- Rows: `border-b border-border/50 transition-colors hover:bg-muted/40`
- Destructive/edit actions hidden until row hover (`opacity-0 group-hover:opacity-100`)

Empty states are minimal: a faded icon + one or two lines of text. No illustrations, no big CTAs, no onboarding wizards.

Event kinds use colored `Badge` with `getSeriesColor()` from `src/lib/event-colors.ts` (consistent palette across pages). IDs and codes use `font-mono`. Times use 24-hour clock, with `HoverSwap` to toggle between relative and absolute. Links use `text-link hover:underline underline-offset-4`.
