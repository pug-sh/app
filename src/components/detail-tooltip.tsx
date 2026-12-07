import type { ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

type DetailTooltipProps = {
  detail?: ReactNode
  children: ReactNode
  className?: string
  contentClassName?: string
}

export const DetailTooltip = ({ detail, children, className, contentClassName }: DetailTooltipProps) => {
  const triggerClassName = cn('inline-flex min-w-0 max-w-full', className)

  if (!detail) {
    return <span className={triggerClassName}>{children}</span>
  }

  return (
    <Tooltip>
      <TooltipTrigger render={<span className={triggerClassName} />}>{children}</TooltipTrigger>
      {/* The card portals out of <main> and its no-capture marker, and shows customer data, so it carries its own:
          otherwise a click on a value in it sends that value's text to our click capture. */}
      <TooltipContent side="top" align="start" className={contentClassName} data-pug-no-capture>
        {detail}
      </TooltipContent>
    </Tooltip>
  )
}

// Container styling for the bespoke inline tooltips: zero the default tooltip
// padding (the inline row owns it), soften the corner, and use a diffuse shadow.
// Wider than the 20rem a sentence tooltip gets, which a plain Chrome on Mac row
// already outgrows, but never wider than the viewport.
export const tooltipPanelContent =
  'p-0 rounded-lg shadow-[0_10px_30px_-12px_rgba(24,24,27,0.25)] max-w-[min(28rem,calc(100vw-1rem))]'

// Bespoke inline tooltip: a horizontal spec line of TooltipInlineItem groups, between hairline
// dividers. The panel has a max width, so a line too long for it wraps between groups, and a group
// too long on its own wraps inside. Each group draws its own leading divider, and the row is pulled
// one divider slot (mx-2.5 either side of a w-px rule) left inside a clip, so the group that starts
// a line, the first or one that wrapped, has its divider cut off rather than left as a stray bar.
export const TooltipInline = ({ items }: { items: ReactNode[] }) => (
  <div className="px-3 py-2 text-xs">
    <div className="overflow-hidden">
      <div className="-ml-[calc(--spacing(5)+1px)] flex flex-wrap items-center gap-y-1">{items}</div>
    </div>
  </div>
)

// Top-aligned, with the icon boxed to one line's height, so a group that wraps keeps its icon and
// label on its first line.
export const TooltipInlineItem = ({
  icon,
  label,
  version,
}: {
  icon?: ReactNode
  label: ReactNode
  version?: ReactNode
}) => (
  <span className="flex min-w-0 items-start">
    <span className="mx-2.5 mt-px h-3.5 w-px shrink-0 bg-border" />
    <span className="flex min-w-0 items-start gap-1.5">
      {icon ? <span className="inline-flex h-4 shrink-0 items-center">{icon}</span> : null}
      <span className="font-medium text-foreground wrap-anywhere">{label}</span>
      {/* Squeezed first, so a long version wraps before its label breaks. */}
      {version ? (
        <span className="shrink-1000 font-mono text-xs text-muted-foreground tabular-nums wrap-anywhere">
          {version}
        </span>
      ) : null}
    </span>
  </span>
)
