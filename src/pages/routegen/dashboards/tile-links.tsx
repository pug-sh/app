import { BookOpen, ChartLine, ContactRound } from 'lucide-react'
import { trackFeature } from '@/analytics/pug'
import { EventsLink } from '@/components/events-link'
import ProjectLink from '@/components/project-link'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { chartEntry, type TileLinks } from '@/lib/insights-link'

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
        Open in Insights
      </DropdownMenuItem>
    ) : null}
    {events ? (
      <DropdownMenuItem
        render={<EventsLink to={events} />}
        onClick={() => trackFeature({ featureId: `${place}.tile_see_events`, featureName: 'See tile events' })}
      >
        <BookOpen className="size-4" />
        See events
      </DropdownMenuItem>
    ) : null}
    {people ? (
      <DropdownMenuItem
        render={<ProjectLink href={people} state={chartEntry()} />}
        onClick={() => trackFeature({ featureId: `${place}.tile_see_people`, featureName: 'See tile people' })}
      >
        <ContactRound className="size-4" />
        See people
      </DropdownMenuItem>
    ) : null}
  </>
)
