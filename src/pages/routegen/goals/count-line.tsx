import { t } from '@lingui/core/macro'
import { Skeleton } from '@/components/ui/skeleton'

// How many did what is picked in a form, or that nobody could count it. In an element of its own, or a page translator
// would leave the last one standing beside it.
export const CountLine = ({ pending, counted }: { pending: boolean; counted?: string }) => {
  if (pending) return <Skeleton className="h-3 w-56 bg-muted-foreground/15" />
  return <span>{counted ?? t`Couldn't count it just now`}</span>
}
