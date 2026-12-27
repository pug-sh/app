import { t } from '@lingui/core/macro'
import type { LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { roomInCh } from '@/lib/wide-letters'

export const OptionChip = <T extends string | number>({
  label,
  icon: Icon,
  options,
  value,
  onChange,
  stableWidth = false,
  isOptionDisabled,
}: {
  label: string
  icon?: LucideIcon
  // An indented one is a shortcut that belongs to the option above it.
  options: readonly { label: string; value: T; indented?: boolean }[]
  value: T
  onChange: (v: T) => void
  stableWidth?: boolean
  // Returns a disabled-reason (shown as a tooltip) for an option, or null when enabled.
  isOptionDisabled?: (value: T) => string | null
}) => {
  const [open, setOpen] = useState(false)
  const current = options.find(o => o.value === value)
  // A value absent from options renders raw, so the stable width has to measure what is
  // actually on screen: measuring only the option labels lets a longer fallback push the
  // chip past the width that was supposed to be stable.
  const displayLabel = current?.label ?? String(value)
  const widestLabel = Math.max(...options.map(option => roomInCh(option.label)), roomInCh(displayLabel))
  const valueMinWidth = stableWidth ? `${widestLabel}ch` : undefined

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* On a phone a long value takes two lines, and the chip grows with it. */}
      <PopoverTrigger className="inline-flex min-h-7 text-left text-xs border border-border rounded-md overflow-hidden hover:bg-muted/40 transition-colors">
        <span className="px-2 text-muted-foreground bg-muted/50 flex items-center text-xs gap-1">
          {Icon && <Icon className="w-3 h-3" />}
          {label}
        </span>
        <span className="px-2 py-1 flex items-center" style={{ minWidth: valueMinWidth }}>
          {displayLabel}
        </span>
      </PopoverTrigger>
      <PopoverContent align="start" className={cn(stableWidth ? 'w-(--anchor-width)' : 'w-auto', 'p-1')}>
        <div className="flex flex-col gap-0.5">
          {options.map(opt => {
            const rawReason = isOptionDisabled?.(opt.value)
            // A returned string means disabled, even a blank one: the tooltip is the explanation,
            // not the constraint, so a caller that fumbles its message must not thereby re-enable
            // an option it meant to block. Null is the only "enabled" answer.
            const disabled = rawReason != null
            const disabledReason = rawReason?.trim() ? rawReason : t`Not available for the current selection`
            let optionClassName = 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
            if (opt.value === value) {
              optionClassName = 'bg-muted text-foreground font-medium'
            }
            if (disabled) {
              optionClassName = 'text-faint'
            }
            const button = (
              <button
                key={String(opt.value)}
                type="button"
                aria-disabled={disabled}
                onClick={() => {
                  if (disabled) return
                  onChange(opt.value)
                  setOpen(false)
                }}
                className={cn(
                  'px-3 py-1.5 text-xs text-left rounded-md transition-colors',
                  opt.indented && 'pl-6',
                  disabled ? 'cursor-not-allowed' : 'cursor-pointer',
                  stableWidth && 'w-full whitespace-nowrap',
                  optionClassName,
                )}
              >
                {opt.label}
              </button>
            )
            if (!disabled) return button
            return (
              <Tooltip key={String(opt.value)}>
                <TooltipTrigger render={button} />
                <TooltipContent side="right" className="text-xs">
                  {disabledReason}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
