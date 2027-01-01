import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { type ReactNode, useState } from 'react'
import CodeBlock from '@/components/code-block'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { PUBLIC_KEY_PLACEHOLDER } from '@/hooks/use-api-keys'
import { cn } from '@/lib/utils'
import { EVENTS_URL } from '../server-url'
import { FALLBACK_SINCE, loaderCode, npmCode, oneTagCode } from './proxy-snippets'

const ADDED = /^ {2}(endpoint|fallbackEndpoint):/

const Small = ({ children }: { children: ReactNode }) => <p className="text-xs text-muted-foreground">{children}</p>

const Tab = ({ on, onPick, children }: { on: boolean; onPick: () => void; children: ReactNode }) => (
  <button
    type="button"
    aria-pressed={on}
    onClick={onPick}
    className={cn(
      'rounded-md px-2 py-1 text-xs font-medium transition-colors',
      on ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
    )}
  >
    {children}
  </button>
)

// The code that makes a site use its proxy. `npm` and `script` say what to do with it, for a site that has the package and
// for one with a script tag. Without a `publicKey` it isn't known yet, and an empty one says that the project has none.
export const EndpointCode = ({
  address,
  publicKey,
  npm,
  script,
}: {
  address: string
  publicKey?: string
  npm: ReactNode
  script: ReactNode
}) => {
  const project = useAtomValue(activeProjectAtom)
  const [hasTag, setHasTag] = useState(false)
  if (!project) return null

  const snippet = [project.id, publicKey || PUBLIC_KEY_PLACEHOLDER, address] as const
  const copyable = publicKey !== undefined
  const usualHost = <span translate="no">{EVENTS_URL.replace(/^https?:\/\//, '')}</span>
  return (
    <div className="space-y-2">
      <Small>{hasTag ? script : npm}</Small>
      <div role="group" aria-label={t`How your site loads Pug`} className="flex gap-1">
        <Tab on={!hasTag} onPick={() => setHasTag(false)}>
          {/* oxlint-disable-next-line pug/no-bare-text -- a product name */}
          <span translate="no">npm</span>
        </Tab>
        <Tab on={hasTag} onPick={() => setHasTag(true)}>
          <Trans>Script</Trans>
        </Tab>
      </div>
      {hasTag ? (
        <CodeBlock code={loaderCode(...snippet)} copyable={copyable} context="own_domain_snippet:script" />
      ) : (
        <CodeBlock code={npmCode(...snippet)} marked={ADDED} copyable={copyable} context="own_domain_snippet:npm" />
      )}
      <Small>
        {hasTag ? (
          <Trans>If your proxy ever stops answering, browsers send to {usualHost} instead.</Trans>
        ) : (
          <Trans>
            If your proxy ever stops answering, browsers send to {usualHost} instead. That needs browser SDK{' '}
            {FALLBACK_SINCE} or later.
          </Trans>
        )}
      </Small>
      {hasTag && (
        <div className="space-y-2 pt-2">
          <Small>
            <Trans>Or, under a strict CSP (no inline script)</Trans>
          </Small>
          <CodeBlock code={oneTagCode(...snippet)} copyable={copyable} context="own_domain_snippet:one_tag" />
          <Small>
            <Trans>This one loads only through your proxy. While that is down, new visitors aren't counted.</Trans>
          </Small>
        </div>
      )}
    </div>
  )
}
