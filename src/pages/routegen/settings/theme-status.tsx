import type { MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { FetchStatus } from '@/data/theme.atoms'
import { sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { IssueList } from '@/pages/routegen/settings/theme-issues'
import type { ModeChoice } from '@/pages/routegen/settings/theme-target'
import type { LibraryEntry } from '@/theme/library'
import { isUrlTarget, parseReference } from '@/theme/reference'
import { parseDefaultThemeFile, readOfficial } from '@/theme/repository'

/** A theme and how it takes its mode: "Clay, always light". */
export const withMode = (name: string, mode: ModeChoice) => {
  if (mode === 'light') return t`${name}, always light`
  return mode === 'dark' ? t`${name}, always dark` : t`${name}, follows each member’s mode`
}

/** A file by name and release: "Clay 1.0.0". */
export const fileName = ({ name, release }: Pick<LibraryEntry, 'name' | 'release'>) =>
  release ? `${name} ${release}` : name

// A reference's theme by name, the file's host, and its mode for withMode to word. An official theme reads by how it
// follows and what it is now, or by its slug until it loads, and drops the host once it has. Null for none,
// a reference this build can't read, or an id it doesn't have.
export const describeReference = (value: string, library: LibraryEntry[]) => {
  const reference = parseReference(value)
  if (!reference) return null
  const mode: ModeChoice = reference.pin ?? 'follow'
  const entry = library.find(e => e.id === reference.target)
  const official = parseDefaultThemeFile(reference.target)
  if (official && entry?.family) {
    return { name: readOfficial(entry.family.name, official.track, entry.family.release), host: undefined, mode }
  }
  const host = isUrlTarget(reference.target) ? new URL(reference.target).host : undefined
  const name = official ? readOfficial(entry?.name ?? official.slug, official.track) : (entry?.name ?? host)
  if (!name) return null
  return { name, host, mode }
}

// How the last fetch of a reference's file went this session, when it names a file.
export const statusOf = (value: string, statuses: Record<string, FetchStatus>) => {
  const reference = parseReference(value)
  if (!reference || !isUrlTarget(reference.target) || !Object.hasOwn(statuses, reference.target)) return undefined
  return statuses[reference.target]
}

const FAILED: Record<Extract<FetchStatus, { state: 'failed' }>['reason'], MessageDescriptor> = {
  network: msg`Last check failed: the host couldn’t be reached, or it doesn’t let other sites read the file (CORS).`,
  timeout: msg`Last check failed: the host took too long to answer.`,
  status: msg`Last check failed: the host didn’t return the file.`,
  'too-large': msg`Last check failed: the file is over 64 KB.`,
  insecure: msg`Last check failed: only https URLs can be used.`,
  invalid: msg`Last check failed: the file has errors.`,
}

// A file's last check: still running, its warnings, or why it failed, and how to try again if that's offered.
export const FetchStatusLine = ({ status, onRetry }: { status: FetchStatus; onRetry?: () => void }) => {
  if (status.state === 'loading') {
    return (
      <p className="mt-1 text-xs text-muted-foreground">
        <Trans>Checking the file…</Trans>
      </p>
    )
  }
  if (status.state === 'ok') {
    if (status.warnings === 0) return null
    const warnings = plural(status.warnings, {
      one: 'The file has # warning.',
      other: 'The file has # warnings.',
    })
    return <p className="mt-1 text-xs text-caution">{warnings}</p>
  }
  const { status: code } = status
  const reason =
    status.reason === 'status' && code
      ? t`Last check failed: the host answered ${code}.`
      : i18n._(FAILED[status.reason])
  return (
    <div className="mt-1 space-y-1">
      <p className="text-xs text-negative">
        <span>{reason}</span>
        {sentenceGap()}
        {onRetry && (
          <button type="button" onClick={onRetry} className="text-link hover:underline underline-offset-4">
            <Trans>Try again</Trans>
          </button>
        )}
      </p>
      {status.issues && status.issues.length > 0 && <IssueList issues={status.issues} />}
    </div>
  )
}
