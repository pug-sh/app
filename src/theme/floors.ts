import type { Contrast, Polarity } from './tokens'

// The spec's high-contrast levels in WCAG terms, and Pug's own measured ratios less 10%, pinned so a retune of Pug
// forces a deliberate floor update. The registry reads the heat floor too, which is why these sit apart from the rules.

export const HIGH = { body: 12, secondary: 7, faint: 4.5, fill: 7, data: 3, identity: 4.5, heat: 4.5, nonText: 3 }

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
      'muted-foreground@background': 4.97,
      'muted-foreground@card': 5.1,
      'muted-foreground@popover': 5.1,
      'muted-foreground@muted': 4.55,
      'secondary-foreground@secondary': 7,
      'accent-foreground@accent': 7,
      'link@background': 4.94,
      'link@card': 5.06,
      'positive@background': 6.05,
      'positive@card': 6.2,
      'caution@background': 6.05,
      'caution@card': 6.2,
      'negative@background': 6.06,
      'negative@card': 6.21,
      'chart-label@chart-background': 4.97,
      'chart-marker-foreground@chart-marker-background': 7,
      'syntax-keyword@syntax': 4.81,
      'syntax-string@syntax': 4.78,
      'syntax-class@syntax': 4.84,
      'faint@background': 2.84,
      'faint@card': 2.91,
      'faint@popover': 2.91,
    },
    data: 4.26,
    avatars: 6.72,
    identity: 4.5,
    heat: 3.93,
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
      'muted-foreground@background': 6.06,
      'muted-foreground@card': 5.56,
      'muted-foreground@popover': 5.21,
      'muted-foreground@muted': 5.21,
      'secondary-foreground@secondary': 7,
      'accent-foreground@accent': 7,
      'link@background': 6.06,
      'link@card': 5.56,
      'positive@background': 6.89,
      'positive@card': 6.32,
      'caution@background': 6.81,
      'caution@card': 6.25,
      'negative@background': 6.12,
      'negative@card': 5.62,
      'chart-label@chart-background': 6.06,
      'chart-marker-foreground@chart-marker-background': 7,
      'syntax-keyword@syntax': 7,
      'syntax-string@syntax': 7,
      'syntax-class@syntax': 7,
      'faint@background': 3.21,
      'faint@card': 2.95,
      'faint@popover': 2.76,
    },
    data: 4.02,
    avatars: 6.72,
    identity: 4.5,
    heat: 4.19,
  },
}

export const heatFloor = (polarity: Polarity, level: Contrast) =>
  level === 'high' ? Math.max(HIGH.heat, FLOORS[polarity].heat) : FLOORS[polarity].heat
