// The dashboard's sections, keyed by their path under /p/:projectId. The sidebar labels its links
// with these and the tab title names the open page with them, so the two always agree.
export const SECTION_LABELS = {
  overview: 'Overview',
  live: 'Live',
  dashboards: 'Dashboards',
  insights: 'Insights',
  notes: 'Notes',
  profiles: 'Profiles',
  events: 'Events',
  members: 'Members',
  settings: 'Settings',
}

type Section = keyof typeof SECTION_LABELS

// The line under a section's heading, where it never changes.
export const SECTION_DESCRIPTIONS: Partial<Record<Section, string>> = {
  overview: 'A starter view auto-built from your events',
  dashboards: 'Track the metrics and notes your team checks repeatedly',
  notes: 'What happened in this project, and what came of it',
  profiles: 'Browse profiles collected for this project',
  events: 'Browse raw events across all users',
}

// Own keys only: a URL is free text, and `constructor` is on every object's prototype.
const isSection = (name: string): name is Section => Object.hasOwn(SECTION_LABELS, name)

// The section a page belongs to, and what its address names under it.
export const sectionOf = (path: string) => {
  const [section, item] = path
    .replace(/^\/p\/[^/]+/, '')
    .split('/')
    .filter(Boolean)
  return section && isSection(section) ? { section, item } : null
}
