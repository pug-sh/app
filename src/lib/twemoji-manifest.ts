import manifest from './twemoji-manifest.txt?raw'

// The stem of every emoji Twemoji draws, so the ones public/twemoji/ has a file for.
export const TWEMOJI_STEMS: ReadonlySet<string> = new Set(manifest.trimEnd().split('\n'))
