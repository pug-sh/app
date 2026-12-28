import { t } from '@lingui/core/macro'

const OverviewSectionHeader = ({
  title,
  description,
  count,
}: {
  title: string
  description?: string
  count?: string | number
}) => (
  <div className="flex items-baseline justify-between gap-4">
    <div className="min-w-0">
      <h2 className="text-lg tracking-tight text-foreground">{title}</h2>
      {description ? <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p> : null}
    </div>
    {count !== undefined ? <span className="shrink-0 text-xs text-faint tabular-nums">{count}</span> : null}
  </div>
)

// Drawn before the data too, by the placeholder (overview-skeleton.tsx).
export const ActivityHeader = () => (
  <OverviewSectionHeader title={t`Activity`} description={t`Who's showing up and how engaged they are.`} />
)

export const BreakdownsHeader = () => (
  <OverviewSectionHeader title={t`Breakdowns`} description={t`Click any value to filter the whole view.`} />
)

export default OverviewSectionHeader
