import { Trans } from '@lingui/react/macro'
import { Lightbulb } from 'lucide-react'
import { useMemo } from 'react'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import ProjectLink from '@/components/project-link'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { chartEvent } from '@/lib/insights-link'
import { countIdeaLink, useIdeaLink } from './use-idea-link'

/** In a chart's menu: an idea about the chart's one event. Nothing where it has several, or counts something else. */
export const TestItem = ({ spec, place }: { spec: InsightQuerySpec; place: 'insights' | 'dashboard' }) => {
  const href = useIdeaLink(useMemo(() => chartEvent(spec), [spec]))
  if (!href) return null
  return (
    <DropdownMenuItem render={<ProjectLink href={href} />} onClick={() => countIdeaLink(place)}>
      <Lightbulb className="size-4" />
      <Trans>Test this</Trans>
    </DropdownMenuItem>
  )
}
