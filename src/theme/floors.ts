import type { Contrast, Polarity } from './tokens'

// The spec's high-contrast levels in WCAG terms, and Pug's own measured ratios less 10%, pinned so a retune of Pug
// forces a deliberate floor update. The registry reads the heat floor too, which is why these sit apart from the rules.

export const HIGH = { body: 12, secondary: 7, faint: 4.5, fill: 7, data: 3, identity: 4.5, heat: 4.5, nonText: 3 }

/** What a line, bar or dot needs to be seen at all. Text in its colour is held to the data floor instead. */
const DRAWN_FLOOR = 1.8
export const drawnFloor = (level: Contrast) => (level === 'high' ? HIGH.data : DRAWN_FLOOR)

export type Floors = {
  v2: Record<string, number>
  data: number
  avatars: number
  identity: number
  heat: number
}

/** Pinned standard floors per mode. Regenerate with measureFloors() when Pug is retuned. */
export const FLOORS: Record<Polarity, Floors> = {
  light: {
    v2: {
      'foreground@background': 7,
      'foreground@card': 7,
      'foreground@popover': 7,
      'card-foreground@card': 7,
      'popover-foreground@popover': 7,
      'sidebar-foreground@sidebar': 7,
      'sidebar-accent-foreground@sidebar-accent': 7,
      'muted-foreground@background': 4.19,
      'muted-foreground@card': 4.52,
      'muted-foreground@popover': 4.52,
      'muted-foreground@muted': 4.05,
      'secondary-foreground@secondary': 6.81,
      'accent-foreground@accent': 6.81,
      'link@background': 4.42,
      'link@card': 4.78,
      'positive@background': 6.31,
      'positive@card': 6.82,
      'caution@background': 6.32,
      'caution@card': 6.83,
      'negative@background': 6.32,
      'negative@card': 6.83,
      'chart-label@chart-background': 4.19,
      'chart-marker-foreground@chart-marker-background': 7,
      'syntax-keyword@syntax': 4.32,
      'syntax-string@syntax': 4.67,
      'syntax-class@syntax': 4.53,
      'faint@background': 2.66,
      'faint@card': 2.87,
      'faint@popover': 2.87,
    },
    data: 4.05,
    avatars: 6.72,
    identity: 4.5,
    heat: 4.24,
  },
  dark: {
    v2: {
      'foreground@background': 7,
      'foreground@card': 7,
      'foreground@popover': 7,
      'card-foreground@card': 7,
      'popover-foreground@popover': 7,
      'sidebar-foreground@sidebar': 7,
      'sidebar-accent-foreground@sidebar-accent': 7,
      'muted-foreground@background': 6.54,
      'muted-foreground@card': 5.8,
      'muted-foreground@popover': 5.34,
      'muted-foreground@muted': 5.34,
      'secondary-foreground@secondary': 7,
      'accent-foreground@accent': 6.53,
      'link@background': 5.95,
      'link@card': 5.27,
      'positive@background': 6.91,
      'positive@card': 6.12,
      'caution@background': 6.78,
      'caution@card': 6.01,
      'negative@background': 6.13,
      'negative@card': 5.43,
      'chart-label@chart-background': 6.54,
      'chart-marker-foreground@chart-marker-background': 7,
      'syntax-keyword@syntax': 7,
      'syntax-string@syntax': 7,
      'syntax-class@syntax': 7,
      'faint@background': 3.4,
      'faint@card': 3.01,
      'faint@popover': 2.77,
    },
    data: 4.08,
    avatars: 6.72,
    identity: 4.5,
    heat: 4.18,
  },
}

export const heatFloor = (polarity: Polarity, level: Contrast) =>
  level === 'high' ? Math.max(HIGH.heat, FLOORS[polarity].heat) : FLOORS[polarity].heat
