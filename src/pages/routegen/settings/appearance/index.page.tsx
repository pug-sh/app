import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { useState } from 'react'
import { toast } from 'sonner'
import { useCan } from '@/auth/can'
import {
  activeOverrideAtom,
  fetchStatusAtom,
  keepThemeFileAtom,
  refreshFetchedThemeAtom,
  resolvableLibraryAtom,
  resolvedThemeAtom,
  selectThemeAtom,
  setProjectOverrideAtom,
  storageRefused,
  themeChoiceAtom,
  themeSelectionAtom,
} from '@/data/theme.atoms'
import { themeCatalogAtom } from '@/data/theme-catalog.atoms'
import { activeProjectAtom, saveProjectThemeAtom } from '@/data/workspace.atoms'
import { sentenceGap } from '@/lib/intl'
import { toastRPCError } from '@/lib/rpc-error'
import { type GalleryTheme, isTheme, listingOf, startingFile } from '@/pages/routegen/settings/gallery-themes'
import ThemeGallery from '@/pages/routegen/settings/theme-gallery'
import type { ThemeActions } from '@/pages/routegen/settings/theme-panel'
import { describeReference, FetchStatusLine, statusOf } from '@/pages/routegen/settings/theme-status'
import { modeFor, pinOf, targetFor } from '@/pages/routegen/settings/theme-target'
import type { CheckedFile } from '@/pages/routegen/settings/theme-url-field'
import type { ThemeFamily } from '@/theme/format'
import { isRemoteId } from '@/theme/library'
import { formatReference, parseReference } from '@/theme/reference'
import { isLater } from '@/theme/release'
import type { Polarity } from '@/theme/tokens'
import {
  applyButtons,
  type Destination,
  defaultButton,
  mainDestination,
  mainLabel,
  type Placement,
  unseenHint,
} from './apply'
import HowYouSeeIt from './how-you-see-it'
import InUse from './in-use'
import { lackingNote } from './names'
import PersonalStrip from './personal-strip'
import ProjectDefault from './project-default'
import ProjectStrip from './project-strip'
import { projectTheme } from './project-theme'

const Appearance = () => {
  const choice = useAtomValue(themeChoiceAtom)
  const mode = useAtomValue(resolvedThemeAtom)
  const selection = useAtomValue(themeSelectionAtom)
  const library = useAtomValue(resolvableLibraryAtom)
  const project = useAtomValue(activeProjectAtom)
  const override = useAtomValue(activeOverrideAtom)
  const statuses = useAtomValue(fetchStatusAtom)
  const catalog = useAtomValue(themeCatalogAtom)
  const selectTheme = useSetAtom(selectThemeAtom)
  const setOverride = useSetAtom(setProjectOverrideAtom)
  const refresh = useSetAtom(refreshFetchedThemeAtom)
  const keepFile = useSetAtom(keepThemeFileAtom)
  const saveProjectTheme = useSetAtom(saveProjectThemeAtom)
  const can = useCan()
  const admin = Boolean(project) && can('update', 'project')
  const [saving, setSaving] = useState(false)
  // Once the two differ, the split stays until the page reloads, so it doesn't vanish under the cursor when both match.
  const [keptSplit, setKeptSplit] = useState(false)
  const differ = selection.light !== selection.dark
  if (differ && !keptSplit) setKeptSplit(true)
  const split = differ || keptSplit

  // A project with a theme of its own shows it over yours, so the list applies to it there, and every click shows.
  const theme = project ? projectTheme({ project, override, choice, library, statuses }) : null
  const heldReference = theme?.holds ?? selection[split ? mode : 'light']
  const heldTarget = parseReference(heldReference)?.target ?? heldReference
  const held = { target: heldTarget, family: library.find(entry => entry.id === heldTarget)?.family ?? null }
  const placement: Placement = {
    hasProject: Boolean(project),
    projectHolds: theme?.holds === undefined ? undefined : heldTarget,
    split,
    mode,
    selection,
  }
  const own = placement.projectHolds !== undefined

  // A write the browser refused changed nothing: say so, or the click looks like it did nothing.
  const saved = (ok: boolean) => {
    if (!ok) toast.error(storageRefused())
    return ok
  }
  // The catalog came with each theme's newest file, so a pick of that one paints now rather than once it's fetched.
  // Kept after the choice is saved, or a file could take the last of the room the choice needs. The list is only as new
  // as its last read, so a copy fetched since stays.
  const keepListed = (reference: string) => {
    const listing = listingOf(catalog.themes, parseReference(reference)?.target)
    if (!listing) return
    const { id, family } = targetFor(listing.theme, listing.track)
    const copy = library.find(entry => entry.id === id)?.family
    if (family && (!copy || isLater(family.release, copy.release))) keepFile(id, listing.theme.text)
  }
  const select = (polarity: Polarity | 'both', id: string) => {
    if (!saved(selectTheme({ polarity, id }))) return false
    keepListed(id)
    return true
  }
  const applyToProject = (reference: string | null) => {
    if (!project || !saved(setOverride({ projectId: project.id, reference }))) return false
    if (reference) keepListed(reference)
    return true
  }
  // Your theme is the mode, so a pin has nothing to say there. A project's takes the file's one variant, if that's all.
  const apply = (destination: Destination, target: string, family: ThemeFamily, pin?: Polarity) => {
    if (destination !== 'project') return select(destination, target)
    return applyToProject(formatReference({ target, pin: pinOf(modeFor(family, pin ?? null)) }))
  }
  // The project's default is everyone's, so it saves to the server, and one save at a time across the page.
  const saveDefault = async (reference: string) => {
    keepListed(reference)
    setSaving(true)
    try {
      await saveProjectTheme(reference)
    } catch (err) {
      toastRPCError(err, t`Couldn’t save the default theme`)
    } finally {
      setSaving(false)
    }
  }
  // This browser's own pick for the project paints over the default, so an admin who sets one may not see it.
  const defaultTarget = project ? parseReference(project.defaultTheme)?.target : undefined
  const picked = override === undefined ? undefined : describeReference(override, library)?.name
  const hiddenDefault = choice.source === 'override' && override !== undefined && (
    <p className="text-xs text-muted-foreground">
      <span>
        {picked
          ? t`You picked ${picked} for this project, so that’s what you see.`
          : t`You picked another theme for this project, so that’s what you see.`}
      </span>
      {sentenceGap()}
      <button
        type="button"
        onClick={() => applyToProject(null)}
        className="text-link hover:underline underline-offset-4"
      >
        <Trans>Show the default</Trans>
      </button>
    </p>
  )
  // An admin's second button on a checked link saves the file as the default, in its only mode when it has one.
  const linkAsDefault = {
    label: t`Set as project default`,
    heldLabel: t`Project default`,
    holds: defaultTarget,
    disabled: saving,
    note: hiddenDefault,
    onUse: (file: CheckedFile) => {
      void saveDefault(formatReference({ target: file.url, pin: pinOf(modeFor(file.family, file.pin ?? null)) }))
      keepFile(file.url, file.text)
    },
  }
  const toggleSplit = () => {
    if (!split) {
      setKeptSplit(true)
      return
    }
    if (select('both', selection[mode])) setKeptSplit(false)
  }

  // A theme that isn't held draws the catalog's latest, so a new pick needs no read.
  const actions = (chosen: GalleryTheme): ThemeActions => {
    const { family } = chosen
    if (!family) return { buttons: [] }
    const buttons = applyButtons({ ...chosen, family }, placement)
    const hint = unseenHint(buttons, placement, choice.source !== 'personal')
    const status = chosen.held ? statusOf(heldReference, statuses) : undefined
    const painting = isTheme(chosen, choice.selection[mode])
    const paints = library.find(entry => entry.id === choice.selection[mode])?.family
    const lacking = painting && paints && !paints.variants[mode]
    // Last, so the filled button never changes everyone's theme. A new pick starts on the newest major line.
    const forEveryone = admin ? defaultButton(chosen, defaultTarget) : null
    const setDefault = forEveryone && {
      id: forEveryone.id,
      label: forEveryone.label,
      disabled: forEveryone.held || saving,
      onClick: () =>
        void saveDefault(formatReference({ target: startingFile(chosen), pin: pinOf(modeFor(family, null)) })),
    }
    return {
      buttons: [
        ...buttons.map(button => ({
          id: button.id,
          label: button.label,
          disabled: button.held,
          onClick: () => apply(button.id, startingFile(chosen), family),
        })),
        ...(setDefault ? [setDefault] : []),
      ],
      note: (
        <>
          {lacking && <p className="text-xs text-negative">{lackingNote(chosen.name, mode)}</p>}
          {status && (
            <FetchStatusLine
              status={status}
              onRetry={isRemoteId(heldTarget) ? () => void refresh(heldTarget) : undefined}
            />
          )}
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
          {forEveryone?.held && hiddenDefault}
          {admin && chosen.source === 'installed' && (
            <p className="text-xs text-muted-foreground">
              <Trans>Installed themes stay in this browser, so one can’t be the project default.</Trans>
            </p>
          )}
        </>
      ),
    }
  }

  return (
    <div className="space-y-8">
      <HowYouSeeIt />

      <section>
        <InUse split={split} project={theme} onSplit={toggleSplit}>
          {own && project && theme ? (
            <ProjectStrip project={project} theme={theme} onApply={applyToProject} />
          ) : (
            <PersonalStrip split={split} onSelect={id => select(split ? mode : 'both', id)} />
          )}
        </InUse>
      </section>

      {admin && <ProjectDefault saving={saving} onSave={reference => void saveDefault(reference)} />}

      <ThemeGallery
        held={held}
        requires={!own && split ? mode : undefined}
        fileLabel={mainLabel(placement)}
        sharedUse={admin ? linkAsDefault : undefined}
        actions={actions}
        onUseFile={file => {
          if (apply(mainDestination(placement), file.url, file.family, file.pin)) keepFile(file.url, file.text)
        }}
      />
    </div>
  )
}

export default Appearance
