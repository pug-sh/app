import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

// A button that says what it does, and by which key if it has one.
export const IconButton = ({
  label,
  shortcut,
  disabled,
  className,
  onClick,
  children,
}: {
  label: string
  shortcut?: string
  disabled?: boolean
  className?: string
  onClick: () => void
  children: ReactNode
}) => (
  <Tooltip>
    <TooltipTrigger
      aria-label={label}
      aria-keyshortcuts={shortcut}
      onClick={onClick}
      render={
        // It can be what was just pressed, as on the way to the last page, and a plain disabled one drops the focus.
        <Button
          variant="ghost"
          size="icon-sm"
          className={cn('aria-disabled:opacity-50', className)}
          disabled={disabled}
          focusableWhenDisabled
        />
      }
    >
      {children}
    </TooltipTrigger>
    <TooltipContent>
      {label}
      {shortcut && (
        <kbd data-slot="kbd" translate="no" className="border border-border bg-muted/60 px-1.5 font-sans">
          {shortcut}
        </kbd>
      )}
    </TooltipContent>
  </Tooltip>
)
