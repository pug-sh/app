import { Popover } from '@base-ui/react/popover'
import type { ComponentProps } from 'react'
import { SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

// The notes open in a sheet on a phone and a popover elsewhere, and each names itself with its own title. sheet has to
// be what NotesDrawer opened, or the title names a root that isn't there.
type Heading = ComponentProps<typeof SheetTitle> & { sheet: boolean }

export function NoteTitle({ sheet, className, ...props }: Heading) {
  if (sheet) return <SheetTitle className={cn('text-sm', className)} {...props} />
  return <Popover.Title className={cn('font-heading text-sm text-foreground', className)} {...props} />
}

export function NoteDescription({ sheet, className, ...props }: Heading) {
  if (sheet) return <SheetDescription className={cn('text-xs', className)} {...props} />
  return <Popover.Description className={cn('text-xs text-muted-foreground', className)} {...props} />
}
