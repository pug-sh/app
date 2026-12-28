import type { ReactNode } from 'react'

const SectionHeader = ({
  title,
  count,
  description,
}: {
  // ReactNode, not string: a title may hold a name of the project's own, which isn't translated.
  title: ReactNode
  count?: ReactNode
  // It may carry an inline docs link.
  description?: ReactNode
}) => (
  <div className={description ? 'mb-4' : 'mb-2'}>
    <div className="flex items-center gap-2 mb-1">
      <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{title}</span>
      <div className="flex-1 h-px bg-border" />
      {count !== undefined && <span className="text-xs text-muted-foreground">{count}</span>}
    </div>
    {description && <p className="text-xs text-muted-foreground">{description}</p>}
  </div>
)

export default SectionHeader
