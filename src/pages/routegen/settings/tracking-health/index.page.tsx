import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import { reportError } from '@/analytics/sentry'
import { trackingHealthRPCAtom } from '@/api/rpc'
import BusyLabel from '@/components/busy-label'
import LoadError from '@/components/load-error'
import { Button } from '@/components/ui/button'
import { activeProjectAtom, activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { formatRelative, useNow } from '@/hooks/use-relative-time'
import { cn } from '@/lib/utils'
import { Checks, WaitingChecks } from './checks'
import { type Health, readHealth } from './findings'

// The server runs its checks in turn, 12 seconds each at most, and the transport's own limit is that same minute.
const TIMEOUT_MS = 75_000

const ProjectHealth = ({ projectId, timeZone }: { projectId: string; timeZone: string }) => {
  const rpc = useAtomValue(trackingHealthRPCAtom)
  const [last, setLast] = useState<{ health: Health; checkedAt: Date } | null>(null)
  const [checking, setChecking] = useState(true)
  const [failure, setFailure] = useState<'failed' | 'unsupported' | null>(null)
  const running = useRef<AbortController>(null)
  const now = useNow()

  const check = useCallback(async () => {
    const request = new AbortController()
    running.current = request
    const { signal } = request
    setChecking(true)
    try {
      const headers = { 'x-project-id': projectId }
      const answer = await rpc.getTrackingHealth({}, { headers, signal, timeoutMs: TIMEOUT_MS })
      if (signal.aborted) return
      setLast({ health: readHealth(answer, timeZone), checkedAt: new Date() })
      setFailure(null)
    } catch (err) {
      if (signal.aborted) return
      setFailure(err instanceof ConnectError && err.code === Code.Unimplemented ? 'unsupported' : 'failed')
      reportError(err)
    }
    setChecking(false)
  }, [rpc, projectId, timeZone])

  useEffect(() => {
    void check()
    return () => running.current?.abort()
  }, [check])

  const checkAgain = () => {
    trackFeature({ featureId: 'tracking_health.check_again', featureName: 'Check tracking health again' })
    void check()
  }

  const checkingText = t`Checking your events`
  const failedAgain = t`Couldn't check again, so these are the last results.`
  const failed =
    failure === 'unsupported'
      ? t`This Pug server can't check tracking health yet.`
      : t`Couldn't check this project's events.`
  const said = () => {
    if (checking) return checkingText
    if (failure) return last ? failedAgain : failed
    return last?.health.title
  }

  const body = () => {
    if (!last && failure) {
      return (
        <div className="flex items-center gap-3">
          <p className="text-sm text-muted-foreground">{failed}</p>
          {failure === 'failed' && (
            <Button
              variant="outline"
              size="sm"
              disabled={checking}
              focusableWhenDisabled
              className="aria-disabled:opacity-50 print:hidden"
              onClick={() => void check()}
            >
              <BusyLabel busy={checking}>
                <Trans>Retry</Trans>
              </BusyLabel>
            </Button>
          )}
        </div>
      )
    }
    const checked = last && formatRelative(last.checkedAt, now)
    return (
      <>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg">{last ? last.health.title : checkingText}</h2>
          <div className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            {checked && <span>{t`Checked ${checked}`}</span>}
            <Button
              variant="ghost"
              size="sm"
              aria-label={t`Check again`}
              disabled={checking}
              focusableWhenDisabled
              className="aria-disabled:opacity-50 print:hidden"
              onClick={checkAgain}
            >
              <RefreshCw className={cn('size-3.5', checking && last && 'animate-spin')} />
            </Button>
          </div>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {last ? last.health.note : t`This usually takes a few seconds.`}
        </p>
        {last && failure && (
          <LoadError className="mt-4" message={failedAgain} retry={() => void check()} disabled={checking} />
        )}
        {!last && <WaitingChecks />}
        {last && last.health.findings.length > 0 && (
          <Checks findings={last.health.findings} now={now} checking={checking} onTryAgain={checkAgain} />
        )}
      </>
    )
  }

  return (
    <>
      <div role="status" className="sr-only">
        {said()}
      </div>
      {body()}
    </>
  )
}

const TrackingHealth = () => {
  const project = useAtomValue(activeProjectAtom)
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  // Keyed, so another project starts over instead of under the last one's results.
  return project && <ProjectHealth key={project.id} projectId={project.id} timeZone={timeZone} />
}

export default TrackingHealth
