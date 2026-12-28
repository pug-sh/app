import type { EmojiData, EmojiDataResolver } from 'frimousse'
import { languagePack } from '@/lib/languages'
import { twemojiStem } from '@/lib/twemoji'
import { TWEMOJI_STEMS } from '@/lib/twemoji-manifest'

export type PickerEmoji = EmojiData['emojis'][number]
type EmojibaseEmoji = typeof import('emojibase-data/en/data.json')['default'][number]

const isDrawn = (emoji: string) => TWEMOJI_STEMS.has(twemojiStem(emoji))
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

// All five or none: the tone is one setting for the whole grid. Emojibase numbers them from 1, the lightest.
const skinsOf = (variants: EmojibaseEmoji['skins'] = []): PickerEmoji['skins'] => {
  const [light, mediumLight, medium, mediumDark, dark] = [1, 2, 3, 4, 5].map(
    number => variants.find(({ tone, emoji }) => tone === number && isDrawn(emoji))?.emoji,
  )
  if (!light || !mediumLight || !medium || !mediumDark || !dark) return undefined
  return { light, 'medium-light': mediumLight, medium, 'medium-dark': mediumDark, dark }
}

const englishNames = () =>
  Promise.all([import('emojibase-data/en/data.json'), import('emojibase-data/en/messages.json')])

const load = async (): Promise<EmojiData> => {
  const [[{ default: emojis }, { default: messages }], { default: shortcodes }] = await Promise.all([
    (languagePack()?.emoji ?? englishNames)(),
    // GitHub's, which are the same in every language.
    import('emojibase-data/en/shortcodes/github.json'),
  ])
  // Components are the bare skin tones and hair styles.
  const groups = messages.groups.filter(({ key }) => key !== 'component')
  const offered = new Set(groups.map(({ order }) => order))
  return {
    locale: 'en',
    categories: groups.map(({ order, message }) => ({ index: order, label: capitalize(message) })),
    skinTones: Object.fromEntries(
      messages.skinTones.map(({ key, message }) => [key, capitalize(message)]),
    ) as EmojiData['skinTones'],
    emojis: emojis.flatMap(({ emoji, group, hexcode, label, skins, tags = [], version }) => {
      if (group === undefined || !offered.has(group) || !isDrawn(emoji)) return []
      const codes = [shortcodes[hexcode] ?? []].flat().flatMap(code => [code, `:${code}:`])
      return {
        emoji,
        category: group,
        version,
        label: capitalize(label),
        tags: [...tags, ...codes],
        skins: skinsOf(skins),
      }
    }),
  }
}

let loading: Promise<EmojiData> | undefined

// The emoji Twemoji draws, from the copy of Emojibase the app ships. Frimousse's own data comes from a CDN, and leaves
// out what the browser's font can't draw. A load that fails is tried again the next time.
export const resolvePugEmojiData: EmojiDataResolver = () => {
  loading ??= load().catch(error => {
    loading = undefined
    throw error
  })
  return loading
}

// What to look for in a name or a search: a shortcode can come with its colons or without, and few keyboards have accents.
export const toWords = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\s_:]+/g, ' ')
    .trim()

// How far text is from naming something: under 1 for whole words of the name, under 2 for the start of a word, under 3
// for anywhere else. Among those, the nearer the start, and the more of the name it covers, the nearer it is.
const distance = (name: string, text: string) => {
  const padded = ` ${toWords(name)} `
  for (const [rank, part] of [` ${text} `, ` ${text}`, text].entries()) {
    const at = padded.indexOf(part)
    if (at >= 0) return rank + (at + padded.length - part.length) / 1000
  }
  return Infinity
}

// An emoji's names are its label and its shortcodes. Its keywords come after any of them.
const distanceTo = ({ label, tags }: PickerEmoji, text: string) =>
  Math.min(distance(label, text), ...tags.map(tag => distance(tag, text) + (tag.startsWith(':') ? 0 : 3)))

// What query finds, the best match first.
export const searchEmoji = (emojis: PickerEmoji[], query: string) => {
  const text = toWords(query)
  return emojis
    .map(emoji => ({ emoji, away: distanceTo(emoji, text) }))
    .filter(({ away }) => away < Infinity)
    .sort((a, b) => a.away - b.away)
    .map(({ emoji }) => emoji)
}
