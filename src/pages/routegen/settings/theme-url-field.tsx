import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type ReactNode, useState } from 'react'
import BusyLabel from '@/components/busy-label'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { i18n } from '@/lib/language'
import { IssueList, warningSummary } from '@/pages/routegen/settings/theme-issues'
import ThemePreview from '@/pages/routegen/settings/theme-preview'
import { compileOnce } from '@/theme/compile'
import type { ThemeFamily } from '@/theme/format'
import type { RemoteId } from '@/theme/library'
import { type PastedTheme, resolvePastedTheme } from '@/theme/remote'
import { defaultRepository, repositoryLabel } from '@/theme/repository'
import { POLARITIES, type Polarity } from '@/theme/tokens'

export type CheckedFile = { url: RemoteId; pin?: Polarity; text: string; family: ThemeFamily }

/** A second use for a checked file, shared with every member: it discloses the host, and holds once `holds` is
 * the file. */
export type SharedUse = {
  label: string
  heldLabel: string
  holds: string | undefined
  disabled: boolean
  note?: ReactNode
  onUse: (file: CheckedFile) => void
}

type Failure = Extract<PastedTheme, { ok: false }>

const FAILURE: Record<Failure['reason'], MessageDescriptor> = {
  'not-a-url': msg`Enter an https URL.`,
  insecure: msg`Only https URLs can be used.`,
  network: msg`Couldn’t reach the host, or it doesn’t let other sites read the file (CORS).`,
  timeout: msg`Couldn’t load it. The host took too long to answer.`,
  status: msg`The host didn’t return the file.`,
  'too-large': msg`Theme files are limited to 64 KB.`,
  'not-json': msg`That URL doesn’t return a theme file.`,
}

// The short form only means something in a repository this build reads.
const placeholder = (repository: string | null) => {
  if (!repository) return t`A link to a theme file`
  const address = repositoryLabel(repository)
  return t`${address}/name, or a link to a theme file`
}

const failureMessage = ({ reason, status }: Failure) => {
  if (reason === 'status' && status) return t`The host answered ${status}.`
  return i18n._(FAILURE[reason])
}

const figureLabel = (name: string, polarity: Polarity) => (polarity === 'light' ? t`${name}, light` : t`${name}, dark`)

const lacksNote = (name: string, polarity: Polarity) =>
  polarity === 'light' ? t`${name} has no light variant.` : t`${name} has no dark variant.`

const Report = ({
  result,
  requires,
  useLabel,
  sharedUse,
  onUse,
}: {
  result: PastedTheme
  requires?: Polarity
  useLabel: string
  sharedUse?: SharedUse
  onUse: (file: CheckedFile) => void
}) => {
  if (!result.ok) return <p className="text-xs text-negative">{failureMessage(result)}</p>
  const { check, url, pin, text } = result
  if (!check.ok) {
    return (
      <div className="space-y-2">
        <p className="text-sm">
          <Trans>This file can’t be used.</Trans>
        </p>
        <IssueList issues={check.issues} />
      </div>
    )
  }
  const { family, issues } = check
  const file: CheckedFile = { url, pin, text, family }
  // The mode a split asks of the main use. A shared one has no such need: a default may lack a mode, and says so.
  const lacks = requires && !family.variants[requires]
  const held = sharedUse?.holds === url
  const { host } = new URL(url)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {POLARITIES.filter(polarity => family.variants[polarity]).map(polarity => (
          <figure key={polarity} className="w-36 space-y-1">
            <span className="block h-20 overflow-hidden rounded-md">
              <ThemePreview compiled={compileOnce({ id: url, builtin: false, family, polarity })} />
            </span>
            <figcaption className="text-xs text-muted-foreground">{figureLabel(family.name, polarity)}</figcaption>
          </figure>
        ))}
      </div>
      {issues.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm">{warningSummary(issues)}</p>
          <IssueList issues={issues} />
        </div>
      )}
      {sharedUse && (
        <p className="text-xs text-muted-foreground">{t`Members’ browsers will load this file from ${host}.`}</p>
      )}
      {lacks && <p className="text-xs text-muted-foreground">{lacksNote(family.name, requires)}</p>}
      {(!lacks || sharedUse) && (
        <div className="flex flex-wrap items-center gap-2">
          {!lacks && (
            <Button size="sm" variant="outline" onClick={() => onUse(file)}>
              {useLabel}
            </Button>
          )}
          {sharedUse && (
            <Button
              size="sm"
              variant="ghost"
              disabled={held || sharedUse.disabled}
              focusableWhenDisabled
              onClick={() => sharedUse.onUse(file)}
              className="aria-disabled:opacity-50"
            >
              {held ? sharedUse.heldLabel : sharedUse.label}
            </Button>
          )}
        </div>
      )}
      {held && sharedUse.note}
    </div>
  )
}

// Checks a pasted URL from this browser, the origin members' browsers fetch from too, and reports it.
const ThemeUrlField = ({
  label = t`Theme URL`,
  requires,
  useLabel,
  sharedUse,
  onUse,
}: {
  label?: string
  requires?: Polarity
  useLabel: string
  sharedUse?: SharedUse
  onUse: (file: CheckedFile) => void
}) => {
  const [input, setInput] = useState('')
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<PastedTheme | null>(null)

  // Check is disabled while one runs, which blocks Enter too, so checks never overlap.
  const check = async () => {
    setChecking(true)
    setResult(await resolvePastedTheme(input))
    setChecking(false)
  }

  return (
    <div className="space-y-3">
      <form
        className="flex gap-2"
        onSubmit={event => {
          event.preventDefault()
          void check()
        }}
      >
        <Input
          aria-label={label}
          placeholder={placeholder(defaultRepository())}
          value={input}
          onChange={event => setInput(event.target.value)}
        />
        <Button type="submit" variant="outline" size="sm" disabled={checking || input.trim() === ''}>
          <BusyLabel busy={checking}>
            <Trans>Check</Trans>
          </BusyLabel>
        </Button>
      </form>
      {result && (
        <div role="status">
          <Report result={result} requires={requires} useLabel={useLabel} sharedUse={sharedUse} onUse={onUse} />
        </div>
      )}
    </div>
  )
}

export default ThemeUrlField
