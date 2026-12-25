import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useSetAtom } from 'jotai'
import { Check, Copy, ExternalLink, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { highlight, type LanguageName } from 'sugar-high'
import { ApiKeyKind, type Project } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import CopyableCode from '@/components/copyable-code'
import ProjectLink from '@/components/project-link'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { useApiKeys } from '@/hooks/use-api-keys'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { pollOverviewSchemaAtom } from './overview.atoms'
import { PLATFORM_ORDER, PLATFORMS, type PlatformId, platformLabel } from './setup-platforms'

// Stands in for the project's public key in the snippets when there is none to show. Once the key
// state resolves, that is a fact (every public key was revoked) and the placeholder is honest,
// where an empty string would silently ship a broken init. While the key is still unresolved it is
// not a fact, so those snippets withhold Copy instead (see publicKeyPending).
const PUBLIC_KEY_PLACEHOLDER = 'YOUR_PUBLIC_KEY'

// `copyable` is opt-out so a caller can suppress Copy for code it knows is provisional: the
// placeholder below reads exactly like the docs' own "fill this in" convention, so a copy taken
// mid-load is indistinguishable from a finished snippet and fails only once it is running in the
// user's app.
const CodeBlock = ({
  code,
  lang,
  copyable = true,
  context,
}: {
  code: string
  lang?: LanguageName
  copyable?: boolean
  context?: string
}) => {
  const { copied, copy } = useCopyToClipboard()
  // sugar-high returns an HTML string of token spans colored via `--sh-*` CSS vars (themed in
  // index.css under `.sugar-high`). Safe to inject because the input is trusted: our own static
  // snippets plus the project's backend-issued public key, never user input. (sugar-high also
  // entity-escapes the code, but the safety rests on the trusted input, not the highlighter.)
  const html = useMemo(() => highlight(code, { lang }), [code, lang])
  return (
    <div className="group relative">
      <pre
        translate="no"
        className="sugar-high overflow-x-auto rounded-md border border-border/50 bg-muted/50 p-3 pr-10 font-mono text-xs leading-relaxed"
      >
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: trusted sugar-high output, see above */}
        <code dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
      {copyable && (
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={() => copy(code, context)}
          className="absolute right-1.5 top-1.5 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:bg-muted any-pointer-coarse:opacity-100 print:hidden"
        >
          {copied ? <Check className="h-3 w-3 text-positive" /> : <Copy className="h-3 w-3" />}
        </Button>
      )}
    </div>
  )
}

const SetupMode = ({ project }: { project: Project }) => {
  const poll = useSetAtom(pollOverviewSchemaAtom)
  const { keys, loading: keysLoading, refreshing: keysRefreshing, error: keysError, reload: reloadKeys } = useApiKeys()
  const [platformId, setPlatformId] = useState<PlatformId>('web')
  const [refreshing, setRefreshing] = useState(false)

  const platform = PLATFORMS[platformId]
  const platformName = platformLabel(platformId)

  // Any public key authenticates the project, so take the first one: the backend resolves a
  // project by the key's own token, with no notion of a primary. It can be absent: every public
  // key is revocable, including the starter one created with the project.
  const publicKey = keys.find(k => k.kind === ApiKeyKind.PUBLIC)?.key ?? ''

  // Loading, or the fetch failed: the key is unknown rather than absent, so the placeholder the
  // snippets fall back to isn't true yet, and snippets carrying it withhold Copy.
  const publicKeyPending = keysLoading || !!keysError

  // Poll for the project's first events every 5s. When they land, overviewSchemaAtom gains an
  // event and the page swaps to the dashboard, unmounting this screen and clearing the interval.
  // The request is skipped while the tab is backgrounded (document.hidden).
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) poll()
    }, 5000)
    return () => clearInterval(id)
  }, [poll])

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      // An explicit user action deserves feedback the silent background poll skips.
      const ok = await poll()
      if (!ok) toast.error(t`Could not check for events. Please try again.`)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="space-y-8">
      <section>
        <SectionHeader title={t`API Keys`} />
        <div className="max-w-xl">
          <CopyableCode label={t`Project ID`} trackAs="Project ID" value={project.id} />
        </div>
        {keysError ? (
          <div className="mt-3 flex items-center gap-3">
            <p className="text-sm text-muted-foreground">{keysError}</p>
            <Button variant="outline" size="sm" onClick={reloadKeys} disabled={keysRefreshing}>
              <Trans>Retry</Trans>
            </Button>
          </div>
        ) : keysLoading || publicKey ? (
          <div className="max-w-xl">
            <CopyableCode label={t`Public Key`} trackAs="Public Key" value={publicKey || null} />
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            <Trans>
              This project has no public key.{' '}
              <ProjectLink href="/settings/project" className="text-link underline-offset-4 hover:underline">
                Create one
              </ProjectLink>{' '}
              to start sending events.
            </Trans>
          </p>
        )}
      </section>

      <section className="space-y-3">
        <SectionHeader title={t`Install the SDK`} />

        <div className="@container flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex h-7 max-w-full items-center overflow-x-auto rounded-md border border-border text-xs">
            {PLATFORM_ORDER.map((id, i) => (
              <span key={id} className="inline-flex h-full items-center">
                {i > 0 && <span className="h-full w-px bg-border" />}
                <button
                  type="button"
                  translate={typeof PLATFORMS[id].label === 'string' ? 'no' : undefined}
                  onClick={() => setPlatformId(id)}
                  className={cn(
                    'inline-flex h-full items-center gap-1.5 whitespace-nowrap px-2.5 transition-colors @max-[26rem]:px-1',
                    platformId === id ? 'bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <img
                    src={PLATFORMS[id].icon}
                    alt=""
                    aria-hidden
                    draggable={false}
                    className="size-4 saturate-[0.5] @max-[37rem]:hidden"
                  />
                  {platformLabel(id)}
                </button>
              </span>
            ))}
          </span>

          <a
            href={platform.docsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-link underline-offset-4 hover:underline"
          >
            {t`${platformName} docs`}
            <ExternalLink className="size-3" />
          </a>
        </div>

        {platform.needsPrivateKey && (
          <p className="text-xs text-muted-foreground">
            <Trans>
              The server SDK authenticates with a private key.{' '}
              <ProjectLink href="/settings/project" className="text-link underline-offset-4 hover:underline">
                Create one in settings
              </ProjectLink>
              . It is shown once, when created.
            </Trans>
          </p>
        )}

        {platform.sections.map(section => (
          <div key={section.label.id} className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">{i18n._(section.label)}</p>
            <CodeBlock
              code={section.code(project.id, publicKey || PUBLIC_KEY_PLACEHOLDER)}
              lang={section.lang}
              copyable={!(publicKeyPending && section.credential === 'public')}
              // Which platform's which snippet got copied: the strongest activation signal on this
              // screen. platformId is stable ('web'/'node'/…); the section's name is our own, never customer text, and
              // stays English here whatever language it shows in.
              context={`sdk_snippet:${platformId}:${section.label.message}`}
            />
          </div>
        ))}
      </section>

      <div className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-4">
        <span className="relative flex size-2" aria-hidden>
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-link opacity-60" />
          <span className="relative inline-flex size-2 rounded-full bg-link" />
        </span>
        <p className="text-xs text-muted-foreground">
          <Trans>Waiting for your first events. This page switches to your dashboard automatically.</Trans>
        </p>
        <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing}>
          <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <Trans>Check now</Trans>
        </Button>
      </div>
    </div>
  )
}

export default SetupMode
