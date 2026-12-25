import type { ReactNode } from 'react'
import { ListLink } from '@/components/list-link'
import { cn } from '@/lib/utils'

const LOOK = cn('flex h-6 items-center text-xs whitespace-nowrap text-link underline-offset-4 hover:underline')

/**
 * From what a page shows to the page that goes on with it. Without an address it isn't there, and null keeps its room
 * until the page knows where it leads. `includeBots` is for a list, which needs the bots switch set. `onClick` is for
 * counting its use.
 */
export const OnwardLink = ({
  href,
  includeBots,
  onClick,
  className,
  children,
}: {
  href: string | null | undefined
  includeBots?: boolean
  onClick: () => void
  className?: string
  children: ReactNode
}) => {
  if (href === undefined) return null
  if (href === null) {
    return (
      <span aria-hidden className={cn(LOOK, className, 'invisible')}>
        {children}
      </span>
    )
  }
  return (
    <ListLink to={{ href, includeBots }} onClick={onClick} className={cn(LOOK, className)}>
      {children}
    </ListLink>
  )
}
