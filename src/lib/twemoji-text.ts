import { twemojiStem } from './twemoji'
import { TWEMOJI_STEMS } from './twemoji-manifest'

const graphemes = new Intl.Segmenter()

// A lone code point such as the copyright sign is an emoji only when the text asks for one, with U+FE0F after it.
const isEmoji = (grapheme: string) =>
  TWEMOJI_STEMS.has(twemojiStem(grapheme)) && ([...grapheme].length > 1 || /^\p{Emoji_Presentation}$/u.test(grapheme))

// A text in order, with each emoji Twemoji draws split from the text around it.
export const twemojiInText = (text: string) => {
  const parts: (string | { emoji: string })[] = []
  let plain = ''
  for (const { segment } of graphemes.segment(text)) {
    if (!isEmoji(segment)) {
      plain += segment
      continue
    }
    if (plain) parts.push(plain)
    plain = ''
    parts.push({ emoji: segment })
  }
  if (plain) parts.push(plain)
  return parts
}
