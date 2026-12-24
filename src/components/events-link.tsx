import { useSetAtom } from 'jotai'
import type { ComponentProps } from 'react'
import ProjectLink from '@/components/project-link'
import { includeBotsAtom } from '@/data/bots.atoms'
import type { TileLinks } from '@/lib/insights-link'

/**
 * A link to the Events page that sets the bots switch as the list it opens needs it. Events, Live and Profiles share
 * the switch, and only a new tab reads it off the address. wouter calls `onClick` for a plain click alone, so a click
 * that opens a new tab leaves this tab's switch as it is.
 */
export const EventsLink = ({
  to,
  onClick,
  ...props
}: { to: NonNullable<TileLinks['events']> } & Omit<ComponentProps<typeof ProjectLink>, 'href'>) => {
  const setIncludeBots = useSetAtom(includeBotsAtom)
  return (
    <ProjectLink
      {...props}
      href={to.href}
      onClick={event => {
        onClick?.(event)
        if (to.includeBots !== undefined) setIncludeBots(to.includeBots)
      }}
    />
  )
}
