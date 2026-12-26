import { atomWithDefault } from 'jotai/utils'
import { readIncludeBotsParam } from '@/hooks/use-filter-query-params'

// One setting across Events, Live and the profiles list, because each runs its own query and moving
// between them must not silently re-hide traffic you asked to see. A profile's own pages opt out and
// always read bots in: you are looking at that one person. Insights (in its URL) and dashboard tiles (in
// their spec) keep their own, and the Overview has none. A link to a chart hands this one on where the chart counts
// what the page lists: from Events, and from a list about an event on Profiles. The URL seeds this but is read once per
// store, never subscribed: an in-app link carrying `bots=1` would be overwritten, so ListLink sets the atom as it is
// clicked, and the parameter serves a new tab.
export const includeBotsAtom = atomWithDefault(() => readIncludeBotsParam())
