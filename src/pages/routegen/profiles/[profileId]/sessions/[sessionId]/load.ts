import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'

// Five pages of the feed's largest (1,000). The feed serves newest first, so a session past it is cut at its start.
export const SESSION_EVENT_CAP = 5000

type Page = { events: ActivityEvent[]; nextPageToken: string }

// Reads a session's feed, page by page, up to the cap. A page that fails fails the whole load, so part of a session is
// never read as if it were all of it.
export const loadSession = async (fetchPage: (pageToken: string) => Promise<Page>) => {
  const events: ActivityEvent[] = []
  let token = ''
  do {
    const page = await fetchPage(token)
    events.push(...page.events)
    token = page.nextPageToken
  } while (token !== '' && events.length < SESSION_EVENT_CAP)
  return { events, truncated: token !== '' }
}
