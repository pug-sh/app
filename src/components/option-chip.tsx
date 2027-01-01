import { t } from '@lingui/core/macro'
import { ChevronDown, type LucideIcon } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { roomInCh } from '@/lib/wide-letters'

type Option<T> = {
  label: string
  value: T
  // The heading it stands under, with those beside it that have the same.
  group?: string
  // In its own words, since a tooltip never shows on a touch screen.
  hint?: ReactNode
}

const byHeading = <T,>(options: readonly Option<T>[]) => {
  const groups: { heading?: string; options: Option<T>[] }[] = []
  for (const option of options) {
    const last = groups.at(-1)
    if (last && last.heading === option.group) last.options.push(option)
    else groups.push({ heading: option.group, options: [option] })
  }
  return groups
}

export const OptionChip = <T extends string | number>({
  label,
  icon: Icon,
  options,
  value,
  onChange,
  stableWidth = false,
  isOptionDisabled,
  reasonsInList = false,
  footer,
  translate,
}: {
  // Without one it is a word in a sentence.
  label?: string
  icon?: LucideIcon
  options: readonly Option<T>[]
  value: T
  onChange: (v: T) => void
  stableWidth?: boolean
  // Returns a disabled-reason (shown as a tooltip) for an option, or null when enabled.
  isOptionDisabled?: (value: T) => string | null
  // Shows such a reason in the option instead, in the place of its hint.
  reasonsInList?: boolean
  // Below the options.
  footer?: (close: () => void) => ReactNode
  // For options that are names of the customer's, such as events. Their hints are ours.
  translate?: 'no'
}) => {
  const [open, setOpen] = useState(false)
  const headingId = useId()
  const current = options.find(o => o.value === value)
  // A value absent from options renders raw, so the stable width has to measure what is
  // actually on screen: measuring only the option labels lets a longer fallback push the
  // chip past the width that was supposed to be stable.
  const displayLabel = current?.label ?? String(value)
  const widestLabel = Math.max(...options.map(option => roomInCh(option.label)), roomInCh(displayLabel))
  const valueMinWidth = stableWidth ? `${widestLabel}ch` : undefined

  const renderOption = (opt: Option<T>) => {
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
    const hint = disabled && reasonsInList ? disabledReason : opt.hint
    const button = (
      <button
        key={String(opt.value)}
        type="button"
        aria-disabled={disabled}
        onClick={({ currentTarget }) => {
          if (disabled) return
          // A tap may not move the focus, and a field in the footer asks what it was left for.
          currentTarget.focus()
          onChange(opt.value)
          setOpen(false)
        }}
        className={cn(
          'px-3 py-1.5 text-xs text-left rounded-md transition-colors',
          disabled ? 'cursor-not-allowed' : 'cursor-pointer',
          stableWidth && 'w-full whitespace-nowrap',
          optionClassName,
        )}
      >
        {translate ? <span translate={translate}>{opt.label}</span> : opt.label}
        {/* Set in, or it reads as the next option: both are the same grey. */}
        {hint ? (
          <span className={cn('block pl-2 font-normal', !disabled && 'text-muted-foreground')}>{hint}</span>
        ) : null}
      </button>
    )
    if (!disabled || reasonsInList) return button
    return (
      <Tooltip key={String(opt.value)}>
        <TooltipTrigger render={button} />
        <TooltipContent side="right" className="text-xs">
          {disabledReason}
        </TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* On a phone a long value takes two lines, and the chip grows with it. */}
      <PopoverTrigger className="inline-flex min-h-7 text-left text-xs border border-border rounded-md overflow-hidden hover:bg-muted/40 transition-colors">
        {label ? (
          <span className="px-2 text-muted-foreground bg-muted/50 flex items-center text-xs gap-1">
            {Icon && <Icon className="w-3 h-3" />}
            {label}
          </span>
        ) : null}
        <span translate={translate} className="px-2 py-1 flex items-center" style={{ minWidth: valueMinWidth }}>
          {displayLabel}
        </span>
        {label ? null : <ChevronDown className="mr-2 size-3 shrink-0 self-center text-muted-foreground" />}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={cn(
          stableWidth ? 'w-(--anchor-width)' : 'w-auto',
          'max-h-(--available-height) max-w-(--available-width) overflow-y-auto p-1',
        )}
      >
        <div className="flex flex-col gap-0.5">
          {byHeading(options).map(({ heading, options }, index) =>
            heading ? (
              <div
                key={heading}
                role="group"
                aria-labelledby={`${headingId}-${index}`}
                className="flex flex-col gap-0.5"
              >
                <p
                  id={`${headingId}-${index}`}
                  className="px-3 pt-2 pb-1 text-xs uppercase tracking-wider text-muted-foreground"
                >
                  {heading}
                </p>
                {options.map(renderOption)}
              </div>
            ) : (
              options.map(renderOption)
            ),
          )}
          {footer?.(() => setOpen(false))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
