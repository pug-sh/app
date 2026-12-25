import { t } from '@lingui/core/macro'
import type { Project } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import type { FetchStatus } from '@/data/theme.atoms'
import { describeReference, statusOf, withMode } from '@/pages/routegen/settings/theme-status'
import type { ThemeChoice } from '@/theme/choice'
import type { LibraryEntry } from '@/theme/library'
import { isUrlTarget, parseReference } from '@/theme/reference'

/** What This project holds, the short form its chip shows, and the sentence under the chips. */
export type ProjectTheme = { holds?: string; chip: string; sentence: string }

export const projectTheme = ({
  project,
  override,
  choice,
  library,
  statuses,
}: {
  project: Project
  override?: string
  choice: ThemeChoice
  library: LibraryEntry[]
  statuses: Record<string, FetchStatus>
}): ProjectTheme => {
  const holds = override ?? (project.defaultTheme || undefined)
  const projectDefault = describeReference(project.defaultTheme, library)
  const defaultStatus = statusOf(project.defaultTheme, statuses)

  if (choice.source === 'override') {
    const using = override === undefined ? null : describeReference(override, library)
    const name = `${using?.name ?? library.find(entry => entry.id === choice.selection.light)?.name}`
    return { holds, chip: name, sentence: t`Using ${name} in this project.` }
  }
  if (choice.source === 'project' && projectDefault) {
    const { name } = projectDefault
    const inItsMode = withMode(name, choice.pin ?? 'follow')
    return { holds, chip: t`Default: ${name}`, sentence: t`Project default: ${inItsMode}` }
  }
  if (projectDefault?.host && defaultStatus?.state !== 'failed') {
    return { holds, chip: t`Loading…`, sentence: t`Loading this project’s theme…` }
  }
  if (project.defaultTheme !== '') {
    return {
      holds,
      chip: t`Couldn’t load`,
      sentence: t`Couldn’t load this project’s theme. Showing your theme instead.`,
    }
  }
  return { holds, chip: t`Same as your theme`, sentence: t`No project default, using your theme` }
}

/**
 * The line for an override chooseTheme skipped, naming what paints in its place: never Pug here, since the project's
 * default or the member's own theme takes over.
 */
export const skippedOverride = ({
  override,
  choice,
  library,
  statuses,
}: {
  override?: string
  choice: ThemeChoice
  library: LibraryEntry[]
  statuses: Record<string, FetchStatus>
}) => {
  if (override === undefined || choice.source === 'override') return null
  const target = parseReference(override)?.target ?? override
  const copy = library.find(entry => entry.id === target)
  const name = describeReference(override, library)?.name ?? target
  const byDefault = choice.source === 'project'
  if (copy ? !copy.family : !isUrlTarget(target)) {
    return byDefault
      ? t`${name} can’t be used, so the project default is showing instead.`
      : t`${name} can’t be used, so your theme is showing instead.`
  }
  if (!copy && statusOf(override, statuses)?.state === 'failed') {
    return byDefault
      ? t`${name} hasn’t loaded, so the project default is showing instead.`
      : t`${name} hasn’t loaded, so your theme is showing instead.`
  }
  return null
}
