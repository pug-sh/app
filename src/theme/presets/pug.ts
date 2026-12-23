import { DEFAULT_AVATARS } from '../data-palette'
import type { ThemeFile } from '../format'

// Pug's look, as data. Every grey carries one faint ink-blue tint, in both modes. One indigo is the button, the
// link, the first series and the heatmap; the other data colours are the family in HUES. Red, amber and green are
// one hue each, as a fill and as text.

// Pug in high contrast: roots, and the heatmap cells other themes measure theirs from. Every other token is solved to
// the high-contrast targets, headroom over validation's floors. Light sits on pure white; dark on a near-black ink
// ground with light fills carrying dark text, so a button reads as a shape against the canvas as well. The tracked
// builtin-themes.css turns any change into a diff.
const HIGH_INKS = { 'heat-ink-dark': '#000000', 'heat-ink-light': '#ffffff' } as const

// Retention heatmap, value intensity low to high, in the primary's hue. Light runs pale to deep; dark runs from just
// above the page toward the button's indigo, so a low cell stays quiet on the dark canvas.
const HEAT = {
  light: {
    'heat-1': '#ebf0fe',
    'heat-2': '#cdd8fc',
    'heat-3': '#a9bbf8',
    'heat-4': '#859bf2',
    'heat-5': '#5a6fe2',
    'heat-6': '#4455d0',
    'heat-7': '#3340ab',
  },
  dark: {
    'heat-1': '#1e2231',
    'heat-2': '#242c49',
    'heat-3': '#2a3565',
    'heat-4': '#313e82',
    'heat-5': '#37469f',
    'heat-6': '#3f4ebe',
    'heat-7': '#4859dd',
  },
} as const

// Pug in colourblind-safe: data colours remapped to Okabe–Ito. Failure and success move to vermillion and blue, the
// pair that stays apart under protan, deutan and tritan vision. The breakdown palette is hand-fitted per mode, because
// the standard light fit caps lightness at 0.52 and flattens the very channel colourblind readers lean on (orange and
// vermillion collapse to ΔE 0.001 under deutan). Light carries six colours: yellow can't be both legible on white and
// still yellow. Domain groups keep Pug's hues.
const OUTCOMES = { failure: '#d55e00', success: '#0072b2' }

// One family of eight hues for everything drawn from data: breakdowns take them in this order, and each event group
// takes one. Red and green sit outside it, for outcomes alone. Drawn as written; badge text has a shade of its own.
const HUES = {
  light: {
    indigo: '#4757e2',
    gold: '#dba842',
    orchid: '#b75baa',
    teal: '#309f99',
    clay: '#da713d',
    violet: '#8752d0',
    sky: '#3aa3d9',
    moss: '#6fa350',
    red: '#ce3a3b',
    green: '#31965e',
  },
  dark: {
    indigo: '#5e74e6',
    gold: '#e6ba5c',
    orchid: '#cd73bf',
    teal: '#4ab5af',
    clay: '#e88353',
    violet: '#9e77dc',
    sky: '#4bb3ea',
    moss: '#85b968',
    red: '#ea5653',
    green: '#51b67a',
  },
} as const

const dataFor = (hues: Record<keyof typeof HUES.light, string>) => ({
  adapt: false,
  categorical: [hues.indigo, hues.gold, hues.orchid, hues.teal, hues.clay, hues.violet, hues.sky, hues.moss],
  groups: {
    navigation: hues.indigo,
    interaction: hues.violet,
    lifecycle: hues.clay,
    auth: hues.moss,
    commerce: hues.teal,
    discovery: hues.sky,
    forms: hues.sky,
    media: hues.gold,
    notifications: hues.orchid,
    chat: hues.sky,
    billing: hues.gold,
    support: hues.orchid,
    workspace: hues.clay,
    invitations: hues.moss,
    files: hues.moss,
    integrations: hues.orchid,
    api: hues.violet,
    sharing: hues.clay,
    failure: hues.red,
    success: hues.green,
  },
  // Events that share a chart most often are told apart rather than shaded alike.
  events: {
    scroll: hues.sky,
    screen_view: hues.violet,
    product_viewed: hues.gold,
    checkout_started: hues.clay,
    purchase: hues.orchid,
  },
  avatars: DEFAULT_AVATARS,
})

// High contrast fits the family to its own floor.
const HIGH_BREAKDOWNS = {
  light: ['#5062ba', '#8a6300', '#98478d', '#007b76', '#a94a13', '#7854af', '#0073a2', '#487a26'],
  dark: ['#7b93f7', '#cca141', '#d57bc7', '#4bb6b0', '#e88353', '#ad86ed', '#46afe5', '#81b464'],
}

export const pug = {
  version: 1,
  name: 'Pug',
  contrast: 'standard',
  variants: {
    light: {
      colors: {
        // The sidebar's grey is the shell the page panel sits on.
        background: '#fcfcfd',
        foreground: '#22242b',
        card: '#ffffff',
        'card-foreground': '#22242b',
        popover: '#ffffff',
        'popover-foreground': '#22242b',
        primary: '#4757e2',
        'primary-foreground': '#ffffff',
        // Blue used AS text (links, tinted icons). Decoupled from primary so each mode can tune it
        // without moving the button fill.
        link: '#4757e2',
        secondary: '#f1f2f5',
        'secondary-foreground': '#22242b',
        muted: '#f1f2f5',
        'muted-foreground': '#636770',
        // Fourth ink tier (text-faint): the muted grey stepped lighter. Solid, not alpha: alpha
        // composites to a different weight per mode.
        faint: '#8b8f99',
        accent: '#f1f2f5',
        'accent-foreground': '#22242b',
        destructive: '#ce3a3b',
        'destructive-foreground': '#ffffff',
        border: '#e4e6eb',
        input: '#e4e6eb',
        ring: '#4757e2',
        success: '#31965e',
        warning: '#dba842',
        // Text tier for the semantic hues: a fill and coloured text pull lightness in opposite
        // directions, so each has its own token. Chroma held at the series cap.
        positive: '#18673d',
        caution: '#7a5215',
        negative: '#a72c2d',
        // Semantic chart hues, a touch darker than dark mode to read on the light ground.
        'chart-1': '#4757e2',
        'chart-2': '#31965e',
        'chart-3': '#dba842',
        'chart-4': '#b75baa',
        'chart-5': '#ce3a3b',
        sidebar: '#f1f2f5',
        'sidebar-foreground': '#353841',
        'sidebar-primary': '#4757e2',
        'sidebar-primary-foreground': '#ffffff',
        // The active nav item is a piece of the page panel on the shell.
        'sidebar-accent': '#fcfcfd',
        'sidebar-accent-foreground': '#22242b',
        'sidebar-border': '#e4e6eb',
        'sidebar-ring': '#4757e2',
        'chart-background': '#fcfcfd',
        'chart-foreground': '#22242b',
        'chart-foreground-muted': '#636770',
        'chart-label': '#636770',
        'chart-line-primary': '#4757e2',
        'chart-line-secondary': '#31965e',
        'chart-crosshair': '#636770',
        'chart-grid': '#e4e6eb',
        'chart-brush-border': '#e4e6eb',
        'chart-tooltip-background': '#ffffff',
        'chart-tooltip-foreground': '#22242b',
        'chart-tooltip-muted': '#636770',
        'chart-marker-background': '#f1f2f5',
        'chart-marker-border': '#cdd0d8',
        'chart-marker-foreground': '#22242b',
        'chart-scale-01': 'oklch(0.98 0.003 106)',
        'chart-scale-02': 'oklch(0.92 0.008 106)',
        'chart-scale-03': 'oklch(0.82 0.015 106)',
        'chart-scale-04': 'oklch(0.68 0.02 106)',
        'chart-scale-05': 'oklch(0.55 0.025 106)',
        'chart-scale-pattern-color': 'oklch(0.96 0.005 106)',
        ...HEAT.light,
        'heat-ink-dark': '#1b2158',
        'heat-ink-light': '#ffffff',
        'heat-1-ink': '#1b2158',
        'heat-2-ink': '#1b2158',
        'heat-3-ink': '#1b2158',
        'heat-4-ink': '#1b2158',
        'heat-5-ink': '#ffffff',
        'heat-6-ink': '#ffffff',
        'heat-7-ink': '#ffffff',
        // Name chips: only L and C are used; the hue comes from the name.
        'identity-surface': 'oklch(0.925 0.012 0)',
        'identity-ink': 'oklch(0.45 0.035 0)',
        'syntax-keyword': 'oklch(0.53 0.15 333)',
        'syntax-string': 'oklch(0.5 0.09 190)',
        'syntax-class': 'oklch(0.52 0.17 272)',
      },
      data: dataFor(HUES.light),
      modes: {
        'high-contrast': {
          colors: {
            background: 'oklch(1 0 0)',
            primary: 'oklch(0.45 0.2 272)',
            destructive: 'oklch(0.44 0.18 25)',
            success: 'oklch(0.5 0.15 145)',
            warning: 'oklch(0.62 0.15 70)',
            'chart-1': 'oklch(0.45 0.2 272)',
            'chart-2': 'oklch(0.5 0.15 145)',
            'chart-3': 'oklch(0.58 0.14 70)',
            'chart-4': 'oklch(0.47 0.18 330)',
            'chart-5': 'oklch(0.5 0.19 25)',
            'chart-crosshair': 'oklch(0.25 0.05 265)',
            'chart-scale-01': 'oklch(0.98 0.003 106)',
            'chart-scale-02': 'oklch(0.92 0.008 106)',
            'chart-scale-03': 'oklch(0.82 0.015 106)',
            'chart-scale-04': 'oklch(0.68 0.02 106)',
            'chart-scale-05': 'oklch(0.55 0.025 106)',
            'chart-scale-pattern-color': 'oklch(0.96 0.005 106)',
            ...HEAT.light,
            ...HIGH_INKS,
          },
          data: { adapt: true, categorical: HIGH_BREAKDOWNS.light },
        },
        colourblind: {
          data: {
            adapt: true,
            groups: OUTCOMES,
            categorical: ['#005181', '#9e6c00', '#007eb1', '#007655', '#9b4200', '#8a0060'],
          },
        },
      },
    },
    dark: {
      colors: {
        // The sidebar's near-black is the shell; the page panel sits a step above it, cards a step
        // above that.
        background: 'oklch(0.1829 0.0083 274.43)',
        // Short of white: at body size a brighter ink glares. Text on fills stays white.
        foreground: 'oklch(0.8982 0.0069 274.43)',
        card: 'oklch(0.2232 0.0098 274.43)',
        'card-foreground': 'oklch(0.8982 0.0069 274.43)',
        popover: 'oklch(0.2478 0.0099 274.43)',
        'popover-foreground': 'oklch(0.8982 0.0069 274.43)',
        primary: '#4757e2',
        'primary-foreground': '#ffffff',
        // Lighter than primary, which is too deep to read as text on these grounds.
        link: '#8397e8',
        secondary: 'oklch(0.2478 0.0099 274.43)',
        'secondary-foreground': 'oklch(0.8982 0.0069 274.43)',
        muted: 'oklch(0.2478 0.0099 274.43)',
        'muted-foreground': 'oklch(0.6899 0.0136 274.43)',
        faint: 'oklch(0.5321 0.0160 274.43)',
        // Above popover: menu-item hovers render on popovers.
        accent: 'oklch(0.2936 0.0112 274.43)',
        'accent-foreground': 'oklch(0.8982 0.0069 274.43)',
        destructive: '#ce3a3b',
        'destructive-foreground': '#ffffff',
        success: '#51b67a',
        warning: '#e6ba5c',
        // The fills' hues, light enough to read as text here.
        positive: '#52b97c',
        caution: '#c99e52',
        negative: '#f07871',
        // Translucent white, so one border reads on the panel, cards and menus.
        // input stays SOLID: form controls use dark:bg-input/30, and /NN multiplies alpha away.
        border: 'oklch(1 0 0 / 0.08)',
        input: 'oklch(0.2478 0.0099 274.43)',
        ring: '#8397e8',
        // A rung below body ink: data reads as data, never the loudest thing on the page.
        'chart-1': '#5e74e6',
        'chart-2': '#51b67a',
        'chart-3': '#e6ba5c',
        'chart-4': '#cd73bf',
        'chart-5': '#ea5653',
        sidebar: 'oklch(0.1493 0.0046 274.43)',
        'sidebar-foreground': 'oklch(0.7795 0.0118 274.43)',
        'sidebar-primary': '#4757e2',
        'sidebar-primary-foreground': '#ffffff',
        // The panel's own tone, held below card so the active nav item never outshines content.
        'sidebar-accent': 'oklch(0.1829 0.0083 274.43)',
        'sidebar-accent-foreground': 'oklch(0.8586 0.0083 274.43)',
        'sidebar-border': 'oklch(1 0 0 / 0.08)',
        'sidebar-ring': '#8397e8',
        'chart-background': 'oklch(0.1829 0.0083 274.43)',
        'chart-foreground': 'oklch(0.8982 0.0069 274.43)',
        'chart-foreground-muted': 'oklch(0.6899 0.0136 274.43)',
        'chart-label': 'oklch(0.6899 0.0136 274.43)',
        'chart-line-primary': '#5e74e6',
        'chart-line-secondary': '#51b67a',
        'chart-crosshair': 'oklch(0.6899 0.0136 274.43)',
        'chart-grid': 'oklch(1 0 0 / 0.08)',
        'chart-brush-border': 'oklch(1 0 0 / 0.08)',
        'chart-tooltip-background': 'oklch(0.2478 0.0099 274.43)',
        'chart-tooltip-foreground': 'oklch(0.8982 0.0069 274.43)',
        'chart-tooltip-muted': 'oklch(0.6899 0.0136 274.43)',
        'chart-marker-background': 'oklch(0.2478 0.0099 274.43)',
        'chart-marker-border': 'oklch(0.3641 0.0143 274.43)',
        'chart-marker-foreground': 'oklch(0.8982 0.0069 274.43)',
        'chart-scale-01': 'oklch(0.205 0.028 265)',
        'chart-scale-02': 'oklch(0.32 0.055 265)',
        'chart-scale-03': 'oklch(0.44 0.08 265)',
        'chart-scale-04': 'oklch(0.56 0.105 265)',
        'chart-scale-05': 'oklch(0.7 0.13 265)',
        'chart-scale-pattern-color': 'oklch(0.2 0.012 265)',
        ...HEAT.dark,
        // Every cell takes the light ink: none is bright enough to want dark text.
        'heat-ink-dark': 'oklch(0.1829 0.0083 274.43)',
        'heat-ink-light': 'oklch(0.9377 0.0068 274.43)',
        'heat-1-ink': 'oklch(0.9377 0.0068 274.43)',
        'heat-2-ink': 'oklch(0.9377 0.0068 274.43)',
        'heat-3-ink': 'oklch(0.9377 0.0068 274.43)',
        'heat-4-ink': 'oklch(0.9377 0.0068 274.43)',
        'heat-5-ink': 'oklch(0.9377 0.0068 274.43)',
        'heat-6-ink': 'oklch(0.9377 0.0068 274.43)',
        'heat-7-ink': 'oklch(0.9377 0.0068 274.43)',
        'identity-surface': 'oklch(0.32 0.016 0)',
        'identity-ink': 'oklch(0.84 0.025 0)',
        'syntax-keyword': 'oklch(0.78 0.12 333)',
        'syntax-string': 'oklch(0.8 0.1 190)',
        'syntax-class': 'oklch(0.78 0.1 272)',
      },
      data: dataFor(HUES.dark),
      modes: {
        'high-contrast': {
          colors: {
            background: 'oklch(0.13 0.01 265)',
            primary: 'oklch(0.82 0.11 272)',
            destructive: 'oklch(0.78 0.13 25)',
            success: 'oklch(0.8 0.14 145)',
            warning: 'oklch(0.85 0.13 80)',
            'chart-1': 'oklch(0.8 0.12 272)',
            'chart-2': 'oklch(0.82 0.14 145)',
            'chart-3': 'oklch(0.86 0.13 80)',
            'chart-4': 'oklch(0.8 0.13 330)',
            'chart-5': 'oklch(0.78 0.14 25)',
            'chart-crosshair': 'oklch(0.85 0.03 265)',
            'chart-scale-01': 'oklch(0.205 0.028 265)',
            'chart-scale-02': 'oklch(0.32 0.055 265)',
            'chart-scale-03': 'oklch(0.44 0.08 265)',
            'chart-scale-04': 'oklch(0.56 0.105 265)',
            'chart-scale-05': 'oklch(0.7 0.13 265)',
            'chart-scale-pattern-color': 'oklch(0.2 0.012 265)',
            ...HEAT.dark,
            ...HIGH_INKS,
          },
          data: { adapt: true, categorical: HIGH_BREAKDOWNS.dark },
        },
        colourblind: {
          data: {
            adapt: true,
            groups: OUTCOMES,
            categorical: ['#56b6ff', '#f9ad00', '#96d7ff', '#00ac7e', '#de6200', '#ff6ec4', '#f5e700'],
          },
        },
      },
    },
  },
} satisfies ThemeFile
