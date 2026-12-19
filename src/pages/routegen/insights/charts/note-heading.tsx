import { Popover } from '@base-ui/react/popover'
import type { ComponentProps } from 'react'
import { SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

// The notes open in a sheet on a phone and a popover elsewhere, and each names itself with its own title. This has to
// pick the same one NotesDrawer does, or the title names a root that isn't there.
export function NoteTitle({ className, ...props }: ComponentProps<typeof SheetTitle>) {
  const isMobile = useIsMobile()
  if (isMobile) return <SheetTitle className={className} {...props} />
  return <Popover.Title className={cn('font-heading text-base text-foreground', className)} {...props} />
}

export function NoteDescription({ className, ...props }: ComponentProps<typeof SheetDescription>) {
  const isMobile = useIsMobile()
  if (isMobile) return <SheetDescription className={className} {...props} />
  return <Popover.Description className={cn('text-sm text-muted-foreground', className)} {...props} />
}
