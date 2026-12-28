import { t } from '@lingui/core/macro'
import { type GalleryTheme, isTheme } from '@/pages/routegen/settings/gallery-themes'
import type { ThemeFamily } from '@/theme/format'
import { POLARITIES, type Polarity } from '@/theme/tokens'

/** Where a theme goes: this project, in this browser, or your own theme in both modes or one. */
export type Destination = 'project' | 'both' | Polarity

/** What decides where a theme goes. `projectHolds` is the target of this project's theme, when it has one. */
export type Placement = {
  hasProject: boolean
  projectHolds?: string
  split: boolean
  mode: Polarity
  selection: Record<Polarity, string>
}

export type ApplyButton = { id: Destination; label: string; held: boolean }
/** An admin's button that changes what everyone in the project sees. */
export type DefaultButton = { id: 'default'; label: string; held: boolean }

const otherMode = (mode: Polarity): Polarity => (mode === 'light' ? 'dark' : 'light')
const label = (held: boolean, use: string, done: string) => (held ? done : use)
const useFor = (polarity: Polarity) => (polarity === 'light' ? t`Use for light` : t`Use for dark`)
const makeMine = (polarity: Polarity) => (polarity === 'light' ? t`Make it my light theme` : t`Make it my dark theme`)
const isMine = (polarity: Polarity) => (polarity === 'light' ? t`Your light theme` : t`Your dark theme`)

/** The destination on screen: a project's own theme shows over yours, and once split, yours is per mode. */
export const mainDestination = ({ projectHolds, split, mode }: Placement): Destination => {
  if (projectHolds !== undefined) return 'project'
  return split ? mode : 'both'
}

export const mainLabel = (placement: Placement) => {
  const destination = mainDestination(placement)
  if (destination === 'project') return t`Use in this project`
  return destination === 'both' ? t`Use this theme` : useFor(destination)
}

/** A theme's buttons, the one that changes what's on screen first. The rest go where the screen can't show. */
export const applyButtons = (theme: GalleryTheme & { family: ThemeFamily }, placement: Placement) => {
  const { hasProject, projectHolds, split, mode, selection } = placement
  const own = projectHolds !== undefined
  const mine = (polarity: Polarity) => isTheme(theme, selection[polarity])

  const inProject = own && isTheme(theme, projectHolds)
  const project: ApplyButton = {
    id: 'project',
    label: own ? label(inProject, t`Use in this project`, t`In use`) : t`Only in this project`,
    held: inProject,
  }
  const both: ApplyButton = {
    id: 'both',
    label: own
      ? label(mine('light'), t`Make it my theme`, t`Your theme`)
      : label(mine('light'), t`Use this theme`, t`In use`),
    held: mine('light'),
  }
  const perMode = (polarity: Polarity): ApplyButton => {
    const held = mine(polarity)
    if (own) return { id: polarity, label: label(held, makeMine(polarity), isMine(polarity)), held }
    const done = polarity === mode ? t`In use` : isMine(polarity)
    return { id: polarity, label: label(held, useFor(polarity), done), held }
  }

  const modes = own ? POLARITIES : [mode, otherMode(mode)]
  const personal = split ? modes.filter(polarity => theme.family.variants[polarity]).map(perMode) : [both]
  if (own) return [project, ...personal]
  return hasProject ? [...personal, project] : personal
}

/** The project default's button, for any track the default follows. An installed theme lives in one browser. */
export const defaultButton = (theme: GalleryTheme, defaultTarget: string | undefined) => {
  if (theme.source === 'installed') return null
  const held = isTheme(theme, defaultTarget)
  const button: DefaultButton = {
    id: 'default',
    label: label(held, t`Set as project default`, t`Project default`),
    held,
  }
  return button
}

/** Where a theme went that the screen can't show, once one of its buttons holds it there. */
export const unseenHint = (buttons: ApplyButton[], placement: Placement, projectShowing: boolean) => {
  const held = (id: Destination) => buttons.some(button => button.id === id && button.held)
  const { projectHolds, split, mode } = placement
  if (projectHolds !== undefined) {
    const yours = buttons.some(button => button.id !== 'project' && button.held)
    if (!yours || !projectShowing || held('project')) return null
    return t`This project uses its own theme. Yours shows in projects without one.`
  }
  if (!split || held(mode)) return null
  const other = otherMode(mode)
  if (!held(other)) return null
  return other === 'light' ? t`You’ll see it in light mode.` : t`You’ll see it in dark mode.`
}
