import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { sentenceGap } from '@/lib/intl'

// Whoever opens one page opens more of them. So an idea about a page goes by others who had opened as many other pages:
// by everything they had done, nearly every page would look good.

// What an event with filters is one of several of. A page or a screen only where nothing else is asked of it: those on
// another plan opened the same page.
const oneOf = (event?: EventFilter) => {
  if (!event?.filters.length) return undefined
  const isOnlyAbout = (...names: string[]) => event.filters.every(({ property }) => names.includes(property))
  // A website sends one for whatever is clicked, a button or not.
  if (event.kind === 'click') return 'click'
  if (event.kind === 'page_view' && isOnlyAbout('$pathname')) return 'page'
  // The SDKs send the first, and somebody's own code can send the other.
  if (event.kind === 'screen_view' && isOnlyAbout('screenName', 'screen_name')) return 'screen'
  return 'other'
}

const asMuch = (event?: EventFilter) => {
  switch (oneOf(event)) {
    case 'page':
      return t`They were just as new here, and had opened as many other pages by then.`
    case 'click':
      return t`They were just as new here, and had clicked as many other things by then.`
    case 'screen':
      return t`They were just as new here, and had opened as many other screens by then.`
    case 'other':
      return t`They were just as new here, and had done as many other things of this kind by then.`
    default:
      return t`They were just as new here, and just as active until then.`
  }
}

// Who the others are that an idea's people stand beside.
export const LikeThem = ({ event, sameKind }: { event?: EventFilter; sameKind: boolean }) => (
  <>
    <Trans>Others like them came in the same month, on the same system and, on a website, from the same source.</Trans>
    {sentenceGap()}
    {asMuch(sameKind ? event : undefined)}
  </>
)

// What to admit where the others were only as active, although the event has others of its kind.
export const onlyAsActive = (event?: EventFilter) => {
  switch (oneOf(event)) {
    case 'page':
      return t`Hardly anybody opened other pages and not this one, so Pug could only go by how active they were.`
    case 'click':
      return t`Hardly anybody clicked other things and not this, so Pug could only go by how active they were.`
    case 'screen':
      return t`Hardly anybody opened other screens and not this one, so Pug could only go by how active they were.`
    // Nearly everybody did this, or it came by itself, as one push among others does. The server doesn't say which.
    case 'other':
      return t`The others may have done fewer things of this kind by then.`
    default:
      return undefined
  }
}
