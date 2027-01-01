import { cn } from '@/lib/utils'

// What stands large on the page, and the lines under it.
export const LARGE = cn('text-3xl leading-tight text-balance wrap-anywhere outline-none')
export const UNDER_LARGE = cn('mt-2 max-w-lg text-sm text-muted-foreground text-pretty')

// What opens more of the page reads as a link, and not as one more button.
export const TEXT_BUTTON = cn(
  'cursor-pointer rounded-sm text-sm text-link underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50',
)
