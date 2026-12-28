import { t } from '@lingui/core/macro'
import { listingOf } from '@/pages/routegen/settings/gallery-themes'
import { describeReference } from '@/pages/routegen/settings/theme-status'
import type { CatalogTheme } from '@/theme/catalog'
import { isRemoteId, type LibraryEntry, type RemoteId } from '@/theme/library'
import { parseReference } from '@/theme/reference'
import { repositoryLabel } from '@/theme/repository'
import type { Polarity } from '@/theme/tokens'

/** Where a held theme comes from, for its byline: its repository, the URL's host, or this browser's library. */
export const sourceOf = (target: string, repository: RemoteId | undefined, copy: LibraryEntry | undefined) => {
  if (repository) return repositoryLabel(repository)
  if (copy?.builtin) return t`Built in`
  return isRemoteId(target) ? new URL(target).host : t({ message: 'Installed', context: 'a theme' })
}

/** A reference by name. Pug when it can't be read, since that's what paints. */
export const themeName = (reference: string, library: LibraryEntry[], catalog: CatalogTheme[]) => {
  const target = parseReference(reference)?.target
  const listing = listingOf(catalog, target)
  if (listing) return library.find(entry => entry.id === target)?.family?.name ?? listing.theme.family.name
  const described = describeReference(reference, library)
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- a product name
  if (!described) return 'Pug'
  return described.host && described.host !== described.name ? `${described.name} (${described.host})` : described.name
}

/** Why Pug paints in a mode the theme's file doesn't have. */
export const lackingNote = (name: string, mode: Polarity) =>
  mode === 'light'
    ? t`${name} has no light version, so Pug is showing instead.`
    : t`${name} has no dark version, so Pug is showing instead.`

export const onlyVariantNote = (name: string, only: Polarity) =>
  only === 'light' ? t`${name} has only a light variant.` : t`${name} has only a dark variant.`
