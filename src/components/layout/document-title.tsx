import { useAtomValue } from 'jotai'
import { useEffect } from 'react'
import { useLocation } from 'wouter'
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import { projectIdOf } from '@/lib/project-path'
import { SECTION_LABELS } from './sections'

// What index.html ships, and what a tab says outside a workspace.
const APP_TITLE = 'Pug'

// Looked up as own keys only: a URL is free text, and `constructor` is on every object's prototype.
const labels: Readonly<Record<string, string>> = SECTION_LABELS

// The section a page belongs to, never the page itself: a profile's ID is often an end-user's email.
const sectionLabel = (path: string) => {
  const section = path.match(/^\/p\/[^/]+\/([^/]+)/)?.[1]
  return section && Object.hasOwn(labels, section) ? labels[section] : undefined
}

// A name someone gave it, or nothing: a blank one would leave an empty slot, and `default` is what signup
// names both a new org and its first project, which tells no two tabs apart.
const chosenName = (name: string | undefined) => {
  const trimmed = name?.trim()
  return trimmed && trimmed.toLowerCase() !== 'default' ? trimmed : undefined
}

const titleOf = (project: string, org: string | undefined, section: string | undefined) => {
  const projectName = chosenName(project)
  const orgName = chosenName(org)
  const sameName = projectName?.toLowerCase() === orgName?.toLowerCase()
  return [projectName, sameName ? undefined : orgName, section, APP_TITLE].filter(Boolean).join(' · ')
}

// Names the open project, its org and the section in the tab title, in that order: a crowded tab strip
// shows only the first twenty or so characters, and two tabs in one org differ only by project.
// The signed-in shell mounts it, so sign-in, the org picker and shared dashboards keep APP_TITLE.
export const DocumentTitle = () => {
  const [location] = useLocation()
  const org = useAtomValue(activeOrgAtom)
  const project = useAtomValue(activeProjectAtom)

  // ProjectSync keeps the previous project active while the one the URL names is "not found".
  const shown = project?.id === projectIdOf(location) ? project : null
  const title = shown ? titleOf(shown.displayName, org?.displayName, sectionLabel(location)) : APP_TITLE

  useEffect(() => {
    document.title = title
    return () => {
      document.title = APP_TITLE
    }
  }, [title])

  return null
}
