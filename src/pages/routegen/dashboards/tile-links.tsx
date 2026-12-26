import { Trans } from '@lingui/react/macro'
import { BookOpen, ChartLine, ContactRound } from 'lucide-react'
import { trackFeature } from '@/analytics/pug'
import { EventsLink } from '@/components/events-link'
import ProjectLink from '@/components/project-link'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { chartEntry, type TileLinks } from '@/lib/insights-link'

// The item hears of every click, and the link only of one that stays in this tab.
export const SeeEventsItem = ({ to, onClick }: { to: NonNullable<TileLinks['events']>; onClick: () => void }) => (
  <DropdownMenuItem render={<EventsLink to={to} />} onClick={onClick}>
    <BookOpen className="size-4" />
    <Trans>See events</Trans>
  </DropdownMenuItem>
)

/** What a tile's menu opens: an item for each page that can ask for what the tile counts. */
export const TileLinkItems = ({
  links: { insights, events, people },
  place,
}: {
  links: TileLinks
  place: 'dashboard' | 'overview'
}) => (
  <>
    {insights ? (
      <DropdownMenuItem
        render={<ProjectLink href={insights} state={chartEntry()} />}
        onClick={() => trackFeature({ featureId: `${place}.tile_open_insights`, featureName: 'Open tile in Insights' })}
      >
        <ChartLine className="size-4" />
        <Trans>Open in Insights</Trans>
      </DropdownMenuItem>
    ) : null}
    {events ? (
      <SeeEventsItem
        to={events}
        onClick={() => trackFeature({ featureId: `${place}.tile_see_events`, featureName: 'See tile events' })}
      />
    ) : null}
    {people ? (
      <DropdownMenuItem
        render={<ProjectLink href={people} state={chartEntry()} />}
        onClick={() => trackFeature({ featureId: `${place}.tile_see_people`, featureName: 'See tile people' })}
      >
        <ContactRound className="size-4" />
        <Trans>See people</Trans>
      </DropdownMenuItem>
    ) : null}
  </>
)
