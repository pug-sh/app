import { TILE_ICON_EMOJIS } from '@/lib/twemoji'

export const TILE_ICON_PALETTE = ['', ...TILE_ICON_EMOJIS] as const

// The server keeps 8 code points. The few emoji longer than that are a couple's kiss with a skin tone, which then goes
// without its tones.
const MAX_ICON_LENGTH = 8
const SKIN_TONE = /[\u{1f3fb}-\u{1f3ff}]/gu

export const tileIcon = (emoji: string) => ([...emoji].length > MAX_ICON_LENGTH ? emoji.replace(SKIN_TONE, '') : emoji)
