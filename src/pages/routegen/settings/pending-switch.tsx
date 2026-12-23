import { Skeleton } from '@/components/ui/skeleton'

// A switch drawn before its answer would show a setting nobody has read yet.
export const PendingSwitch = () => (
  <Skeleton className="inline-block h-4.5 w-8 rounded-full bg-muted-foreground/15 align-middle" />
)
