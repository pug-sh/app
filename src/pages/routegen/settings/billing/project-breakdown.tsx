import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import SectionHeader from '@/components/section-header'
import { SkeletonRows } from '@/components/skeleton-rows'
import { formatEvents } from '@/lib/billing'
import type { SeriesColor } from '@/lib/event-colors'
import { formatPercent } from '@/lib/intl'
import { cn } from '@/lib/utils'
import { othersLabel, type ProjectTotal } from './usage-helpers'

const SKELETON_BLOCKS = ['h-3 w-28', 'ml-auto h-3 w-14', 'ml-auto h-3 w-10']

const ProjectBreakdown = ({
  projectTotals,
  windowTotal,
  colors,
  pendingRows = 1,
}: {
  projectTotals: ProjectTotal[] | null
  windowTotal: number
  colors: SeriesColor[]
  pendingRows?: number
}) => {
  if (projectTotals?.length === 0) return null

  const folded = projectTotals?.filter(p => p.seriesIndex === null).length ?? 0
  const others = othersLabel()
  const description = plural(folded, {
    0: 'Over the selected window.',
    1: `Over the selected window. The smallest is charted inside “${others}”.`,
    other: `Over the selected window. The smallest # are charted together as “${others}”.`,
  })

  // A project with events should never read as a share indistinguishable from none, and anything under 0.05% rounds
  // to "0.0%".
  const share = (total: number) => {
    if (windowTotal <= 0) return '–'
    const pct = (total / windowTotal) * 100
    if (pct > 0 && pct < 0.05) return `<${formatPercent(0.1, 1)}`
    return formatPercent(pct, 1)
  }

  return (
    <section>
      <SectionHeader title={t`By project`} count={projectTotals?.length} description={description} />
      <table className="w-full text-sm">
        {/* Set, so the columns stay put when the totals land. */}
        <colgroup>
          <col className="w-[60%]" />
          <col className="w-[22%]" />
          <col className="w-[18%]" />
        </colgroup>
        <thead>
          <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
            <th className="pb-2 text-left font-medium">
              <Trans>Project</Trans>
            </th>
            <th className="pb-2 text-right font-medium">
              <Trans>Events</Trans>
            </th>
            <th className="pb-2 text-right font-medium">
              <Trans context="a part of the whole">Share</Trans>
            </th>
          </tr>
        </thead>
        {!projectTotals && <SkeletonRows className="h-9.25" blocks={SKELETON_BLOCKS} rows={pendingRows} />}
        <tbody>
          {projectTotals?.map(project => {
            // Read off the row, not its position: the two disagree the moment this table is sorted
            // or filtered, and a mismatch shows only as a wrong colour, which nobody audits.
            // Neutral past the charted set: the one spare hue belongs to the folded band and would
            // read as this row being that series.
            const color = project.seriesIndex === null ? undefined : colors[project.seriesIndex]
            return (
              <tr key={project.projectId} className="border-b border-border/50 transition-colors hover:bg-muted/40">
                <td className="py-2">
                  <span className="flex items-center gap-2">
                    <span
                      className={cn('size-2 shrink-0 rounded-full', !color && 'bg-faint')}
                      style={color && { backgroundColor: color.line }}
                    />
                    <span translate="no" className="truncate">
                      {project.name}
                    </span>
                  </span>
                </td>
                <td className="py-2 text-right tabular-nums">{formatEvents(project.total)}</td>
                <td className="py-2 text-right tabular-nums text-muted-foreground">{share(project.total)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

export default ProjectBreakdown
