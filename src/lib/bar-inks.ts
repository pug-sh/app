import type { CSSProperties } from 'react'
import { TODAYS_BARS } from '@/theme/style'

const ALL_BODY_INK = {
  '--muted-foreground': 'var(--foreground)',
  '--faint': 'var(--foreground)',
  '--link': 'var(--foreground)',
  '--negative': 'var(--foreground)',
} as CSSProperties

/**
 * For a row of a ranked list, which is drawn on its own bar. Only body ink reads on a bar stronger than Pug's, so the
 * row hands it down in place of every other. Undefined where the others still read.
 */
export const barInks = (bars: number) => (bars > TODAYS_BARS ? ALL_BODY_INK : undefined)
