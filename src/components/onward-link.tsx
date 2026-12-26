import type { ReactNode } from 'react'
import ProjectLink from '@/components/project-link'
import { chartEntry } from '@/lib/insights-link'
import { cn } from '@/lib/utils'

const LOOK = cn('flex h-6 items-center text-xs whitespace-nowrap text-link underline-offset-4 hover:underline')

/**
 * From what a page shows to the page that goes on with it. Without an address it isn't there, and null keeps its room
 * until the page knows where it leads. `onClick` is for counting its use.
 */
export const OnwardLink = ({
  href,
  onClick,
  className,
  children,
}: {
  href: string | null | undefined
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
    <ProjectLink href={href} state={chartEntry()} onClick={onClick} className={cn(LOOK, className)}>
      {children}
    </ProjectLink>
  )
}
