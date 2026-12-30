import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { i18n } from '@/lib/language'

// The dashboard's sections, keyed by their path under /p/:projectId. The sidebar labels its links
// with these and the tab title names the open page with them, so the two always agree.
export const SECTION_LABELS = {
  overview: msg`Overview`,
  live: msg`Live`,
  dashboards: msg`Dashboards`,
  insights: msg`Insights`,
  notes: msg`Notes`,
  ideas: msg`Ideas`,
  goals: msg`Goals`,
  profiles: msg`Profiles`,
  replays: msg`Replays`,
  events: msg`Events`,
  members: msg`Members`,
  settings: msg`Settings`,
}

type Section = keyof typeof SECTION_LABELS

const SECTION_DESCRIPTIONS: Partial<Record<Section, MessageDescriptor>> = {
  overview: msg`A starter view auto-built from your events`,
  dashboards: msg`Track the metrics and notes your team checks repeatedly`,
  notes: msg`What happened in this project, and what came of it`,
  ideas: msg`Your ideas about why people come back or reach a goal, and whether they hold up`,
  goals: msg`What you want visitors to do after they arrive. Notes about a surge on your site or new content in your app say how many of them did it.`,
  profiles: msg`Browse profiles collected for this project`,
  replays: msg`Watch recorded visits to your site`,
  events: msg`Browse raw events across all users`,
}

// The line under a section's heading, where it never changes.
export const sectionDescription = (section: Section) => {
  const description = SECTION_DESCRIPTIONS[section]
  return description && i18n._(description)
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
