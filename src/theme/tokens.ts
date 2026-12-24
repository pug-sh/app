// The registry's vocabulary: every themeable token, every event colour group, and the axes a theme
// varies on. Kept free of logic so the format, the registry and the schema generator can all import
// it without pulling each other in.

export const TOKENS = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'link',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'faint',
  'accent',
  'accent-foreground',
  'destructive',
  'destructive-foreground',
  'border',
  'input',
  'ring',
  'success',
  'warning',
  'positive',
  'caution',
  'negative',
  'chart-1',
  'chart-2',
  'chart-3',
  'chart-4',
  'chart-5',
  'sidebar',
  'sidebar-foreground',
  'sidebar-primary',
  'sidebar-primary-foreground',
  'sidebar-accent',
  'sidebar-accent-foreground',
  'sidebar-border',
  'sidebar-ring',
  'chart-background',
  'chart-foreground',
  'chart-foreground-muted',
  'chart-label',
  'chart-line-primary',
  'chart-line-secondary',
  'chart-crosshair',
  'chart-grid',
  'chart-brush-border',
  'chart-tooltip-background',
  'chart-tooltip-foreground',
  'chart-tooltip-muted',
  'chart-marker-background',
  'chart-marker-border',
  'chart-marker-foreground',
  'chart-scale-01',
  'chart-scale-02',
  'chart-scale-03',
  'chart-scale-04',
  'chart-scale-05',
  'chart-scale-pattern-color',
  'heat-1',
  'heat-2',
  'heat-3',
  'heat-4',
  'heat-5',
  'heat-6',
  'heat-7',
  'heat-ink-dark',
  'heat-ink-light',
  'heat-1-ink',
  'heat-2-ink',
  'heat-3-ink',
  'heat-4-ink',
  'heat-5-ink',
  'heat-6-ink',
  'heat-7-ink',
  'identity-surface',
  'identity-ink',
  'syntax-keyword',
  'syntax-string',
  'syntax-class',
  'map-sea',
] as const

export type TokenName = (typeof TOKENS)[number]

// What text and other colours are drawn on: canvas, cards, chips, filled controls, heat cells. These
// must be opaque: validation measures ink against them as solid colours, and the registry derives one
// surface from another's lightness. Lines and inks may be see-through: contrast blends an ink onto
// its ground.
export const SURFACES: ReadonlySet<TokenName> = new Set<TokenName>([
  'background',
  'card',
  'popover',
  'primary',
  'secondary',
  'muted',
  'accent',
  'destructive',
  'sidebar',
  'sidebar-primary',
  'sidebar-accent',
  'chart-background',
  'chart-tooltip-background',
  'chart-marker-background',
  'heat-1',
  'heat-2',
  'heat-3',
  'heat-4',
  'heat-5',
  'heat-6',
  'heat-7',
  'identity-surface',
  'map-sea',
])

export const GROUPS = [
  'navigation',
  'interaction',
  'lifecycle',
  'auth',
  'commerce',
  'discovery',
  'forms',
  'media',
  'notifications',
  'chat',
  'billing',
  'support',
  'workspace',
  'invitations',
  'files',
  'integrations',
  'api',
  'sharing',
  'failure',
  'success',
] as const

export type GroupName = (typeof GROUPS)[number]

export type Polarity = 'light' | 'dark'
export type Contrast = 'standard' | 'high'
export const POLARITIES: Polarity[] = ['light', 'dark']

/** The contrast setting: a level, or whatever the OS asks for. */
export type ContrastSetting = Contrast | 'system'
export type Vision = 'standard' | 'colourblind'
/** How someone sees whichever theme is showing. Personal: no project or reference ever sets it. */
export type AccessMode = { contrast: Contrast; vision: Vision }
export const STANDARD_ACCESS: AccessMode = { contrast: 'standard', vision: 'standard' }
// In this order: the stylesheet's blocks and the sweep read it, and a theme's standard issues come first.
export const ACCESS_MODES: AccessMode[] = [
  STANDARD_ACCESS,
  { contrast: 'high', vision: 'standard' },
  { contrast: 'standard', vision: 'colourblind' },
  { contrast: 'high', vision: 'colourblind' },
]
