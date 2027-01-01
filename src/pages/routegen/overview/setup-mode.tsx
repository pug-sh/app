import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtom, useSetAtom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import type { Project } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import CodeBlock from '@/components/code-block'
import Page from '@/components/layout/page'
import ProjectLink from '@/components/project-link'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { PUBLIC_KEY_PLACEHOLDER, publicKeyOf, useApiKeys } from '@/hooks/use-api-keys'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { chosenName } from '@/lib/chosen-name'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import AgentPrompt from './agent-prompt'
import FirstEventTile from './first-event-tile'
import { pollOverviewSchemaAtom } from './overview.atoms'
import { type CodeSection, PLATFORM_ORDER, PLATFORMS, type PlatformId, platformLabel } from './setup-platforms'
import { setupPrompt } from './setup-prompt'
import { PlatformPicker, type SetupStep, SetupSteps } from './setup-steps'

const CHECK_EVERY_MS = 5000
// Long enough to see the event come in and read its name.
const ARRIVAL_MS = 3000

// Kept in this browser, since setting up a server leads to Settings for its key, and back.
const storedPlatformAtom = atomWithStorage<string>('pug:setupPlatform', 'web', undefined, { getOnInit: true })

const LINK = cn('text-link underline-offset-4 hover:underline')
const FADE_IN = cn('duration-300 motion-safe:animate-in motion-safe:fade-in')

// A chip like those the dashboard has in its place. A null value is on its way. `trackAs` names it in our own analytics,
// in English whatever the label says.
const KeyChip = ({ label, trackAs, value }: { label: string; trackAs: string; value: string | null }) => {
  const { copied, copy } = useCopyToClipboard()
  return (
    <button
      type="button"
      disabled={value === null}
      aria-label={t`Copy ${label}`}
      onClick={() => copy(value ?? '', `identifier:${trackAs}`)}
      className="inline-flex min-h-7 overflow-hidden rounded-md border border-border text-left text-xs transition-colors hover:bg-muted/40"
    >
      <span className="flex items-center bg-muted/50 px-2 text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2 px-2">
        {value === null ? (
          <Skeleton className="h-3 w-44 bg-muted-foreground/15" />
        ) : (
          <code translate="no" className="font-mono">
            {value}
          </code>
        )}
        {copied ? <Check className="size-3 text-positive" /> : <Copy className="size-3 text-muted-foreground" />}
      </span>
    </button>
  )
}

const Hint = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-pretty text-muted-foreground">{children}</p>
)

const SetupMode = ({
  project,
  schema,
  onShown,
}: {
  project: Project
  schema: GetFilterSchemaResponse
  // Called once the first event has been on screen for a moment.
  onShown: () => void
}) => {
  const poll = useSetAtom(pollOverviewSchemaAtom)
  const { keys, loading: keysLoading, refreshing: keysRefreshing, error: keysError, reload: reloadKeys } = useApiKeys()
  const [storedPlatform, setStoredPlatform] = useAtom(storedPlatformAtom)
  const platformId = PLATFORM_ORDER.find(id => id === storedPlatform) ?? 'web'
  // Copying a step's code is as close as the page comes to knowing that it was followed.
  const [taken, setTaken] = useState(0)
  const [checks, setChecks] = useState(0)
  const [misses, setMisses] = useState(0)

  const platform = PLATFORMS[platformId]
  const platformName = platformLabel(platformId)
  const projectName = chosenName(project.displayName)

  const publicKey = publicKeyOf(keys)

  // Loading, or the fetch failed: the key is unknown rather than absent, so the placeholder the
  // snippets fall back to isn't true yet, and snippets carrying it withhold Copy.
  const publicKeyPending = keysLoading || !!keysError

  const arrived = schema.events[0]?.name ?? null
  const hasArrived = arrived !== null

  // Asks at once when the tab is opened again, as it is by someone back from starting their app.
  useEffect(() => {
    if (hasArrived) return
    const check = async () => {
      if (document.hidden) return
      const answered = await poll()
      setMisses(count => (answered ? 0 : count + 1))
      setChecks(count => count + 1)
    }
    const id = setInterval(check, CHECK_EVERY_MS)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', check)
    }
  }, [hasArrived, poll])

  useEffect(() => {
    if (!hasArrived) return
    const id = setTimeout(onShown, ARRIVAL_MS)
    return () => clearTimeout(id)
  }, [hasArrived, onShown])

  const pickPlatform = (id: PlatformId) => {
    setStoredPlatform(id)
    setTaken(0)
  }

  const renderCode = (section: CodeSection, onCopy?: () => void) => (
    <CodeBlock
      key={section.label.id}
      code={section.code(project.id, publicKey || PUBLIC_KEY_PLACEHOLDER)}
      lang={section.lang}
      prominent
      copyable={!(publicKeyPending && section.credential === 'public')}
      onCopy={onCopy}
      // Which platform's which snippet got copied: the strongest activation signal on this
      // screen. platformId is stable ('web'/'node'/…); the section's name is our own, never customer text, and
      // stays English here whatever language it shows in.
      context={`sdk_snippet:${platformId}:${section.trackAs ?? section.label.message}`}
    />
  )

  const renderKeyProblem = () => {
    if (keysError) {
      return (
        <div key="key-problem" className="flex items-center gap-3">
          <Hint>{keysError}</Hint>
          <Button variant="outline" size="sm" onClick={reloadKeys} disabled={keysRefreshing}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      )
    }
    if (keysLoading || publicKey) return null
    return (
      <Hint key="key-problem">
        <Trans>
          This project has no public key.{' '}
          <ProjectLink href="/settings/project" className={LINK}>
            Create one
          </ProjectLink>{' '}
          to start sending events.
        </Trans>
      </Hint>
    )
  }

  const steps: SetupStep[] = []
  const add = (id: string, title: string, render: (onCopy: () => void) => ReactNode) => {
    const at = steps.length + 1
    steps.push({ id, title, content: render(() => setTaken(count => Math.max(count, at))) })
  }
  for (const section of platform.sections) {
    if (section.alternative) continue
    if (platform.needsPrivateKey && steps.length === 1) {
      add('private-key', t`Create a private key`, () => (
        <Hint>
          <Trans>
            Create it in{' '}
            <ProjectLink href="/settings/project" className={LINK}>
              settings
            </ProjectLink>
            , where it is shown once, and set it as{' '}
            <code translate="no" className="font-mono text-xs text-foreground">
              PUG_API_KEY
            </code>{' '}
            in your server's environment.
          </Trans>
        </Hint>
      ))
    }
    add(section.label.id, i18n._(section.label), onCopy => (
      <>
        {section.credential === 'public' && renderKeyProblem()}
        {renderCode(section, onCopy)}
        {platform.sections.map(
          other =>
            other.alternative && (
              <div key={other.label.id} className="space-y-3 pt-2">
                <Hint>{i18n._(other.label)}</Hint>
                {renderCode(other, onCopy)}
              </div>
            ),
        )}
      </>
    ))
  }
  add('run', i18n._(platform.run.title), () => <Hint>{i18n._(platform.run.text)}</Hint>)

  // An agent can take every step but these: nobody else can make the private key, or open the app.
  const firstLeft = platform.needsPrivateKey ? 1 : steps.length - 1

  return (
    <Page
      title={t`Send your first event`}
      description={t`Add Pug to your site, app or server. It takes about five minutes.`}
      actionsWrap
      actions={
        <div className="flex flex-wrap items-center gap-2 xl:justify-end">
          <KeyChip label={t`project ID`} trackAs="Project ID" value={project.id} />
          {(keysLoading || publicKey) && (
            <KeyChip label={t`public key`} trackAs="Public Key" value={publicKey || null} />
          )}
        </div>
      }
    >
      <div className="@container">
        <div className="grid gap-x-12 gap-y-9 @4xl:grid-cols-[58%_minmax(0,1fr)]">
          <div className="@container space-y-7">
            <PlatformPicker value={platformId} onChange={pickPlatform} />
            <AgentPrompt
              prompt={setupPrompt(platformId, project.id, publicKey || PUBLIC_KEY_PLACEHOLDER)}
              copyable={!publicKeyPending || !!platform.needsPrivateKey}
              context={`sdk_prompt:${platformId}`}
              onCopy={() => setTaken(count => Math.max(count, firstLeft))}
            />
            <div key={platformId} className={FADE_IN}>
              <SetupSteps steps={steps} taken={hasArrived ? steps.length : taken} />
            </div>
          </div>

          <div className="space-y-9 self-start @4xl:sticky @4xl:top-8">
            <FirstEventTile
              name={projectName ? <span translate="no">{projectName}</span> : i18n._(platform.run.sender)}
              icon={platform.icon}
              checks={checks}
              failed={misses > 1}
              arrived={arrived}
            />
            <section key={platformId} className={FADE_IN}>
              <SectionHeader title={t`Next`} description={i18n._(platform.later.label)} />
              {renderCode(platform.later)}
              <a
                href={platform.docsUrl}
                target="_blank"
                rel="noreferrer"
                className={cn('mt-4 inline-flex items-center gap-1 text-xs', LINK)}
              >
                {t`${platformName} docs`}
                <ExternalLink className="size-3" />
              </a>
            </section>
          </div>
        </div>
      </div>
    </Page>
  )
}

export default SetupMode
