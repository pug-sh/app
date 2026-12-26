import { createContext, type ReactNode, useMemo } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ChartPart, partLinks, type TileLinks } from '@/lib/insights-link'

type Range = { from: Date; to: Date }

// Where a part of a chart leads, over some of the chart's time or all of it.
type LinksTo = (part?: ChartPart, over?: Range) => Pick<TileLinks, 'events'>

// Null where a chart's parts lead nowhere: on a shared dashboard, whose reader may have no project to open, in a tile
// being edited, and before there is an answer.
export const PartLinksContext = createContext<LinksTo | null>(null)

// Gives the charts inside it the links to what they count. spec and range are those of the answer they draw.
export function PartLinksProvider({
  spec,
  range,
  children,
}: {
  spec: InsightQuerySpec | undefined
  range: Range | undefined
  children: ReactNode
}) {
  const [fromMs, toMs] = [range?.from.getTime(), range?.to.getTime()]
  const linksTo = useMemo<LinksTo | null>(() => {
    if (!spec || fromMs === undefined || toMs === undefined) return null
    const all = { from: new Date(fromMs), to: new Date(toMs) }
    return (part, over = all) => partLinks(spec, over, part)
  }, [spec, fromMs, toMs])
  return <PartLinksContext value={linksTo}>{children}</PartLinksContext>
}

// Counts a use of a chart's See events, by what of the chart it was opened from.
export const countSeeEvents = (openedFrom: 'bucket' | 'range' | 'row' | 'country' | 'chart') =>
  trackFeature({ featureId: 'chart.see_events', featureName: 'See events' }, { openedFrom })
