// Chinese, Japanese and Korean, with their full-width punctuation. Not “ ” or …, which Pug's own fonts draw.
const WIDE = /[\u3000-\u9fff\uac00-\ud7a3\uff01-\uff60]/g

/** Counts the letters about as wide as the type is high. A digit takes little over half of that. */
export const wideLetters = (text: string) => text.match(WIDE)?.length ?? 0

/** About the room a text takes, in `ch`: one for a letter, two for a wide one. A word of capitals can take more. */
export const roomInCh = (text: string) => text.length + wideLetters(text)
