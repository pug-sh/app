import type { SkinTone } from 'frimousse'
import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { atomFamily } from 'jotai-family'
import { twemojiStem } from '@/lib/twemoji'
import { TWEMOJI_STEMS } from '@/lib/twemoji-manifest'

interface EmojiPrefs {
  skinTone: SkinTone
  // The newest first.
  recent: string[]
}

const SKIN_TONES: readonly SkinTone[] = ['none', 'light', 'medium-light', 'medium', 'medium-dark', 'dark']
const MAX_RECENT = 16

// Another build or a hand edit can leave anything in storage.
const readPrefs = (stored: unknown): EmojiPrefs => {
  const { skinTone, recent } = (stored ?? {}) as Partial<Record<keyof EmojiPrefs, unknown>>
  const isDrawn = (emoji: unknown) => typeof emoji === 'string' && TWEMOJI_STEMS.has(twemojiStem(emoji))
  return {
    skinTone: SKIN_TONES.find(tone => tone === skinTone) ?? 'none',
    recent: Array.isArray(recent) ? recent.filter(isDrawn) : [],
  }
}

// A person's, in this browser: several can share one, each signed in to their own account.
export const emojiPrefsAtom = atomFamily((customerId: string) => {
  const storedAtom = atomWithStorage<unknown>(`pug:emoji:${customerId}`, null, undefined, { getOnInit: true })
  return atom(
    get => readPrefs(get(storedAtom)),
    (get, set, changed: Partial<EmojiPrefs>) => {
      try {
        set(storedAtom, { ...readPrefs(get(storedAtom)), ...changed })
      } catch {
        // Storage refused the write; the choice still holds for this session.
      }
    },
  )
})

// recent once emoji is used. The same emoji can be spelled with or without U+FE0F.
export const withRecent = (recent: string[], emoji: string) =>
  [emoji, ...recent.filter(other => twemojiStem(other) !== twemojiStem(emoji))].slice(0, MAX_RECENT)
