import { labelWidth, lettersOf, shorten } from './helpers'

// The arrow between two steps stays with the first.
const WORDS = /(?<=\s)(?!→)/
/** Where a word may break: after what stands between the parts of a name written in code or of an address. */
export const WORD_BREAKS = /(?<=[_./?&-])/
const MAX_LINES = 3

/**
 * Breaks a name at text-xs into lines of at most `room` px: between its words, and inside one that is longer than a
 * line. The last line is cut where the name goes on.
 */
export const nameLines = (name: string, room: number) => {
  const fits = (text: string) => labelWidth(text.trimEnd()) <= room
  const lines = ['']
  const add = (part: string) => {
    const line = lines[lines.length - 1] + part
    if (fits(line)) lines[lines.length - 1] = line
    else lines.push(part)
  }
  for (const word of name.split(WORDS)) {
    for (const part of fits(word) ? [word] : word.split(WORD_BREAKS)) {
      if (fits(part)) add(part)
      else {
        lines.push('')
        for (const letter of lettersOf(part)) add(letter)
      }
    }
  }
  const drawn = lines.filter(Boolean)
  if (drawn.length > MAX_LINES) drawn.push(shorten(drawn.splice(MAX_LINES - 1).join(''), room))
  return drawn.map(line => line.trimEnd())
}
