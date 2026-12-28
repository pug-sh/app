import { Trans } from '@lingui/react/macro'
import { BookOpen, ChartLine, ContactRound } from 'lucide-react'
import { trackFeature } from '@/analytics/pug'
import { ListLink } from '@/components/list-link'
import ProjectLink from '@/components/project-link'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { chartEntry, type ListTarget, type TileLinks } from '@/lib/insights-link'

// The item hears of every click, and the link only of one that stays in this tab.
export const SeeEventsItem = ({ to, onClick }: { to: ListTarget; onClick: () => void }) => (
  <DropdownMenuItem render={<ListLink to={to} />} onClick={onClick}>
    <BookOpen className="size-4" />
    <Trans>See events</Trans>
  </DropdownMenuItem>
)

export const SeePeopleItem = ({ to, onClick }: { to: ListTarget; onClick: () => void }) => (
  <DropdownMenuItem render={<ListLink to={to} />} onClick={onClick}>
    <ContactRound className="size-4" />
    <Trans>See people</Trans>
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
      <SeePeopleItem
        to={people}
        onClick={() => trackFeature({ featureId: `${place}.tile_see_people`, featureName: 'See tile people' })}
      />
    ) : null}
  </>
)
