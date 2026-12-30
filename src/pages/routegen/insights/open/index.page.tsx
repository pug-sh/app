import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { TrendingUp } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useLocation } from 'wouter'
import { useLocationProperty } from 'wouter/use-browser-location'
import { trackFeature } from '@/analytics/pug'
import Page from '@/components/layout/page'
import { SECTION_LABELS } from '@/components/layout/sections'
import { i18n } from '@/lib/language'
import { chartEntry } from '@/lib/page-entry'
import { useRouteParams } from '@/lib/route-params'
import { PageFallback } from '@/pages/page-fallback'
import { openLink, type Refusal } from './question'

const NOT_DRAWN = msg`This chart has something that Insights can't show.`

const REASONS: Record<Refusal, MessageDescriptor> = {
  damaged: msg`The link is incomplete. Copy all of it and try again.`,
  either_or: msg`This chart uses events that match any of several filters. Insights can only show those that match all of them.`,
  newer: NOT_DRAWN,
  not_drawn: NOT_DRAWN,
}

// Where an assistant's link to its numbers leads: on to the same chart in Insights, or to why there is none.
const OpenLink = () => {
  const { projectId } = useRouteParams<{ projectId: string }>()
  const [, navigate] = useLocation()
  const hash = useLocationProperty(() => window.location.hash)
  const { search, refusal } = useMemo(() => openLink(hash), [hash])

  useEffect(() => {
    trackFeature(
      { featureId: 'insights.open_link', featureName: 'Open a chart by link' },
      { outcome: refusal ?? 'opened' },
    )
    if (search) navigate(`/p/${projectId}/insights?${search}`, { replace: true, state: chartEntry() })
  }, [search, refusal, projectId, navigate])

  if (!refusal) return <PageFallback />
  return (
    <Page title={i18n._(SECTION_LABELS.insights)}>
      <div className="flex flex-col items-center justify-center py-24 text-center text-muted-foreground">
        <TrendingUp className="mb-4 size-10 opacity-15" />
        <p className="mb-1 text-sm font-medium">
          <Trans>Couldn't open this chart</Trans>
        </p>
        <p className="max-w-sm text-xs">{i18n._(REASONS[refusal])}</p>
      </div>
    </Page>
  )
}

export default OpenLink
