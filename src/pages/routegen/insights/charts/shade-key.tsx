import { Trans } from '@lingui/react/macro'
import { cn } from '@/lib/utils'

const RUN = `linear-gradient(to right, ${[1, 2, 3, 4, 5, 6, 7].map(step => `var(--heat-${step})`).join(', ')})`

export const ShadeKey = ({ className }: { className?: string }) => (
  <div className={cn('flex items-center gap-2 text-xs text-muted-foreground', className)}>
    <span>
      <Trans context="amount">Low</Trans>
    </span>
    <span className="h-2 w-24 rounded-xs" style={{ background: RUN }} />
    <span>
      <Trans context="amount">High</Trans>
    </span>
  </div>
)
