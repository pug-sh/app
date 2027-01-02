import { Code, ConnectError } from '@connectrpc/connect'
import { atom } from 'jotai'
import { atomWithRefresh } from 'jotai/utils'
import { atomFamily } from 'jotai-family'
import { ProfileSessionSort } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activityRPCAtom, profilesRPCAtom } from '@/api/rpc'
import { eventAvatarUrl } from '@/components/live-map/live-visitors'
import { pageRetryAtom } from '@/data/page-retry.atoms'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { botOf } from '@/lib/auto-properties'
import { isCookielessId } from '@/lib/cookieless'
import { crawlerOf, isCrawlerId } from '@/lib/crawlers'
import { structGet } from '@/lib/struct'
import { tsToDate } from '@/lib/timestamp'

// A profile URL carries whichever id its link had: a pug profile id or an anonymous id from the list, an external or
// anonymous id from events and activity. Get matches any of them in one query. An older server's Get misses external
// ids, so GetByExternalId is asked when Get finds nobody.
//
// `null` resolves to "profile not found": the shell renders an explicit empty state for it.
// Other RPC failures throw and bubble up to the router's error boundary.
const isNotFound = (err: unknown) => err instanceof ConnectError && err.code === Code.NotFound

// Always on here, unlike the list: without it an anonymous bot reads as "not found", and an
// identified one comes back with no activity summary at all, including the bot flag the header shows.
export const profileFamilyAtom = atomFamily((profileId: string) =>
  atom(async get => {
    if (isCookielessId(profileId) || isCrawlerId(profileId)) return null
    const rpc = get(profilesRPCAtom)
    // Above the first await: jotai only tracks a dependency read synchronously.
    const headers = get(projectHeaderAtom)
    get(pageRetryAtom)
    if (!headers) return null

    try {
      const resp = await rpc.get({ id: profileId, includeBots: true }, { headers })
      if (resp.profile) return resp.profile
    } catch (err) {
      if (!isNotFound(err)) throw err
    }

    try {
      const resp = await rpc.getByExternalId({ externalId: profileId, includeBots: true }, { headers })
      return resp.profile ?? null
    } catch (err) {
      if (isNotFound(err)) return null
      throw err
    }
  }),
)

const isAuthError = (err: unknown) =>
  err instanceof ConnectError && (err.code === Code.Unauthenticated || err.code === Code.PermissionDenied)

// Decorative: a failure must not take down the page, but stays distinct from an empty response.
// Refreshable so the heatmap can retry; a plain derived atom would cache the failure for the session.
export const profileStatsFamilyAtom = atomFamily((profileId: string) =>
  atomWithRefresh(async get => {
    const rpc = get(activityRPCAtom)
    const headers = get(projectHeaderAtom)
    get(pageRetryAtom)
    if (!headers) return { resp: null, failed: true as const, error: null }
    try {
      const resp = await rpc.getProfileStats({ distinctId: profileId, includeBots: true }, { headers })
      return { resp, failed: false as const, error: null }
    } catch (err) {
      // Auth failures are session-wide, not a heatmap problem; let the boundary handle them.
      if (isAuthError(err)) throw err
      console.error('GetProfileStats failed; rendering the heatmap as unavailable:', err)
      return { resp: null, failed: true as const, error: err }
    }
  }),
)

export type Assistants = ReadonlyMap<string, { name: string }>

// The same object every time, so that nothing is drawn again for it.
export const NO_ASSISTANTS: Assistants = new Map()

// The sessions that an assistant had for somebody, by id, for the lanes beside their events. Of those events a filter, the
// next page or another day can hold back the one page view that makes a session a visit, so only the server can tell. It
// is asked without a time range, or it would go by the events in that alone.
export const assistantSessionsFamilyAtom = atomFamily((profileId: string) =>
  atomWithRefresh(async (get): Promise<Assistants> => {
    const rpc = get(activityRPCAtom)
    const headers = get(projectHeaderAtom)
    if (!headers) return NO_ASSISTANTS
    try {
      const { sessions } = await rpc.getProfileSessions(
        { distinctId: profileId, pageSize: 1000, includeBots: true },
        { headers },
      )
      return new Map(
        sessions.flatMap(({ sessionId, assistant }) => (assistant ? [[sessionId, assistant] as const] : [])),
      )
    } catch (err) {
      console.error("GetProfileSessions failed; leaving an assistant's sessions without its name:", err)
      return NO_ASSISTANTS
    }
  }),
)

// A crawler has no profile, and a session per active day, so its totals come from one stats read
// rather than summing an unbounded session list.
export const crawlerFamilyAtom = atomFamily((crawlerId: string) =>
  atomWithRefresh(async get => {
    const rpc = get(activityRPCAtom)
    const headers = get(projectHeaderAtom)
    get(pageRetryAtom)
    if (!headers) return { crawler: null, failed: false }

    try {
      const [{ stats }, { events }] = await Promise.all([
        rpc.getProfileStats({ distinctId: crawlerId, includeBots: true }, { headers }),
        rpc.getActivityFeed({ distinctId: crawlerId, pageSize: 1, includeBots: true }, { headers }),
      ])
      const latest = events[0]
      if (!latest) return { crawler: null, failed: false }
      const crawler = {
        ...crawlerOf(latest.autoProperties),
        requests: stats?.totalEvents ?? 0n,
        firstSeen: tsToDate(stats?.firstSeen),
        lastSeen: tsToDate(latest.occurTime),
      }
      return { crawler, failed: false }
    } catch (err) {
      if (isAuthError(err)) throw err
      console.error('Crawler summary failed; rendering the header without it:', err)
      return { crawler: null, failed: true }
    }
  }),
)

// One id is one UTC day (~48 sessions), so one page holds them all; include_bots keeps the bot sessions. The number of
// events and the times are the stats', since passive events are in no session.
export const visitorFamilyAtom = atomFamily((visitorId: string) =>
  atomWithRefresh(async get => {
    const rpc = get(activityRPCAtom)
    const headers = get(projectHeaderAtom)
    get(pageRetryAtom)
    if (!headers) return { visitor: null, failed: false }

    try {
      const [{ stats }, { sessions }, { events }] = await Promise.all([
        rpc.getProfileStats({ distinctId: visitorId, includeBots: true }, { headers }),
        rpc.getProfileSessions(
          { distinctId: visitorId, pageSize: 1000, sort: ProfileSessionSort.STARTED_AT, includeBots: true },
          { headers },
        ),
        rpc.getActivityFeed({ distinctId: visitorId, pageSize: 1, includeBots: true }, { headers }),
      ])
      const latest = events[0]
      if (!latest) return { visitor: null, failed: false }

      const auto = latest.autoProperties
      const visitor = {
        totalEvents: stats?.totalEvents ?? 0n,
        sessions: sessions.length,
        firstSeen: tsToDate(stats?.firstSeen),
        lastSeen: tsToDate(stats?.lastSeen),
        bot: sessions.length > 0 ? sessions.every(s => s.bot) : botOf(auto),
        browser: structGet(auto, '$browser'),
        browserVersion: structGet(auto, '$browserVersion'),
        os: structGet(auto, '$os'),
        osVersion: structGet(auto, '$osVersion'),
        city: structGet(auto, '$city'),
        region: structGet(auto, '$region'),
        country: structGet(auto, '$country'),
        avatarUrl: eventAvatarUrl(latest),
      }
      return { visitor, failed: false }
    } catch (err) {
      if (isAuthError(err)) throw err
      console.error('Visitor summary failed; rendering the header without it:', err)
      return { visitor: null, failed: true }
    }
  }),
)
