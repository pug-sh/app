import type { ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/** One of a few choices that stand side by side. */
export const Choice = ({
  label,
  selected,
  blockedReason,
  onSelect,
}: {
  label: ReactNode
  selected: boolean
  blockedReason?: string | null
  onSelect: () => void
}) => {
  const blocked = blockedReason != null
  const button = (
    <button
      type="button"
      aria-pressed={selected}
      aria-disabled={blocked}
      onClick={() => {
        if (!blocked) onSelect()
      }}
      className={cn(
        'h-7 rounded-md border px-2 text-xs transition-colors',
        selected ? 'border-primary bg-primary/10' : 'border-border',
        blocked ? 'cursor-not-allowed text-faint' : !selected && 'hover:bg-muted/60',
      )}
    >
      {label}
    </button>
  )
  if (!blocked) return button
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent>{blockedReason}</TooltipContent>
    </Tooltip>
  )
}
