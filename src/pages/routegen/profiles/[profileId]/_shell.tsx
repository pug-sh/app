import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { atom, useAtomValue, useSetAtom } from 'jotai'
import { unwrap } from 'jotai/utils'
import { Bot, Copy, UserX } from 'lucide-react'
import type { ReactNode } from 'react'
import { Redirect, useLocation } from 'wouter'
import { reportError } from '@/analytics/sentry'
import type { Profile } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { LocationLabel } from '@/components/country-flag'
import HoverSwap from '@/components/hover-swap'
import Page from '@/components/layout/page'
import { PlatformLabel } from '@/components/platform-label'
import ProjectLink from '@/components/project-link'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatRelative, useRelativeTime } from '@/hooks/use-relative-time'
import { isCookielessId } from '@/lib/cookieless'
import { CRAWLER_CATEGORY_PROPERTY, isCrawlerId } from '@/lib/crawlers'
import { formatCount } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { useProjectPrefix } from '@/lib/project-path'
import { propertyValueLabel } from '@/lib/property-values'
import { useRouteParams } from '@/lib/route-params'
import { formatDateTime, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { type ProfileIdentity, resolveIdentity } from '../_identity'
import StatusDot from '../_status-dot'
import { crawlerFamilyAtom, profileFamilyAtom, visitorFamilyAtom } from './_data'

// The router imports this shell eagerly, so a static avatar import puts DiceBear on every route's first load.
// Not React.lazy, which shows its fallback even with the code loaded: React then holds the tab's content for 300ms.
// If it fails to download, the grey block stays.
const avatarAtom = unwrap(atom(() => import('../_avatar').then(module => module.ProfileAvatar).catch(reportError)))

type Tab = { suffix: string; label: MessageDescriptor }

const TABS = [
  { suffix: '', label: msg`Overview` },
  { suffix: '/events', label: msg`Events` },
  { suffix: '/sessions', label: msg`Sessions` },
  { suffix: '/properties', label: msg`Properties` },
]

// Overview and Properties read the profile, which a visitor or a crawler doesn't have.
const VISITOR_TABS = [
  { suffix: '/events', label: msg`Events` },
  { suffix: '/sessions', label: msg`Sessions` },
]

// The URL after `base`: '' for overview, '/events' / '/sessions/:sessionId' for sub-tabs.
const tailOf = (location: string, base: string) => {
  const baseIdx = location.indexOf(base)
  return baseIdx >= 0 ? location.slice(baseIdx + base.length) : ''
}

// Drilling into '/sessions/:sessionId' should still keep the Sessions tab active.
const isOnTab = (tail: string, suffix: string) =>
  suffix === '' ? tail === '' : tail === suffix || tail.startsWith(`${suffix}/`)

const ShellTabs = ({ tabs, base }: { tabs: Tab[]; base: string }) => {
  const [location] = useLocation()
  const tail = tailOf(location, base)
  const activeTab = tabs.find(t => isOnTab(tail, t.suffix)) ?? tabs[0]

  return (
    <div className="-mt-2 mb-6 border-b border-border print:hidden">
      <nav className="-mb-px flex gap-6 overflow-x-auto">
        {tabs.map(tab => {
          const isActive = tab.suffix === activeTab.suffix
          return (
            <ProjectLink
              key={tab.suffix}
              href={base + tab.suffix}
              className={cn(
                'border-b-2 pb-2 text-sm font-medium transition-colors',
                isActive
                  ? 'border-foreground/50 text-foreground/70'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {i18n._(tab.label)}
            </ProjectLink>
          )
        })}
      </nav>
    </div>
  )
}

const CopyButton = ({ value }: { value: string }) => (
  <button
    type="button"
    onClick={() => navigator.clipboard.writeText(value)}
    className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 any-pointer-coarse:opacity-100 print:hidden text-muted-foreground hover:text-foreground"
    aria-label={t`Copy`}
  >
    <Copy className="w-3 h-3" />
  </button>
)

const Stat = ({ label, value }: { label: string; value: number }) => (
  <div>
    <p className="text-2xl tabular-nums">{formatCount(value)}</p>
    <p className="text-xs text-muted-foreground uppercase tracking-wider">{label}</p>
  </div>
)

const Meta = ({ label, children }: { label?: string; children: ReactNode }) => (
  <span className="flex items-center gap-1.5">
    {label && <span className="text-faint">{label}</span>}
    {children}
  </span>
)

const IdChip = ({ label, value, children }: { label?: string; value: string; children?: ReactNode }) => (
  <span className="group flex min-w-0 items-center gap-1.5">
    {label && <span className="shrink-0 text-faint">{label}</span>}
    <span translate="no" className="min-w-0 truncate font-mono" title={value}>
      {children ?? value}
    </span>
    <CopyButton value={value} />
  </span>
)

// Without an identity while the person is looked up: a grey block, with the avatar's code loading meanwhile.
const HeaderAvatar = ({
  identity,
  bot,
  children,
}: {
  identity?: ProfileIdentity
  bot?: boolean
  children?: ReactNode
}) => {
  const ProfileAvatar = useAtomValue(avatarAtom)

  return (
    <div className="relative shrink-0">
      {identity && ProfileAvatar ? (
        <ProfileAvatar identity={identity} bot={bot} className="size-10 rounded-md" />
      ) : (
        <Skeleton className="size-10 bg-muted-foreground/15" />
      )}
      {children && <span className="absolute -bottom-0.5 -right-0.5">{children}</span>}
    </div>
  )
}

type Activity = {
  bot?: boolean
  firstSeen: Date | null
  lastSeen: Date | null
  browser?: string
  browserVersion?: string
  os?: string
  osVersion?: string
  city?: string
  region?: string
  country?: string
}

const ActivityMeta = ({
  activity,
  created,
  children,
}: {
  activity: Activity
  created?: Date | null
  children?: ReactNode
}) => {
  const lastSeenLive = useRelativeTime(activity.lastSeen)

  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
      {children}
      {activity.bot && (
        <Meta>
          <Bot className="size-3.5" aria-hidden />
          <Trans>Automated traffic</Trans>
        </Meta>
      )}
      {created && (
        <Meta label={t`Created`}>
          <HoverSwap primary={formatDateTime(created)} secondary={formatRelative(created)} />
        </Meta>
      )}
      {activity.firstSeen && (
        <Meta label={t`First seen`}>
          <HoverSwap primary={formatRelative(activity.firstSeen)} secondary={formatDateTime(activity.firstSeen)} />
        </Meta>
      )}
      {activity.lastSeen && (
        <Meta label={t`Last seen`}>
          <HoverSwap primary={lastSeenLive} secondary={formatDateTime(activity.lastSeen)} />
        </Meta>
      )}
      {(activity.browser || activity.os) && (
        <Meta>
          <PlatformLabel
            browser={activity.browser}
            browserVersion={activity.browserVersion}
            os={activity.os}
            osVersion={activity.osVersion}
            bot={activity.bot}
          />
        </Meta>
      )}
      {(activity.city || activity.country) && (
        <Meta>
          <LocationLabel city={activity.city} region={activity.region} country={activity.country} />
        </Meta>
      )}
    </div>
  )
}

const EmptyShell = ({ title, id, message }: { title: string; id: string; message: string }) => (
  <Page title={title} description={id}>
    <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
      <UserX className="w-8 h-8 mb-3 opacity-20" />
      <p className="text-sm">{message}</p>
      <p translate="no" className="mt-1 font-mono text-xs">
        {id}
      </p>
    </div>
  </Page>
)

const PersonHeader = ({ profile }: { profile: Profile }) => {
  const identity = resolveIdentity(profile)
  const firstSeen = tsToDate(profile.activity?.firstSeen)
  const lastSeen = tsToDate(profile.activity?.lastSeen)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 grow basis-[15rem] items-start gap-3">
          <HeaderAvatar identity={identity} bot={profile.activity?.bot}>
            <StatusDot lastSeen={lastSeen} />
          </HeaderAvatar>
          <div className="min-w-0 space-y-1">
            <span translate="no" className={cn('block truncate text-xl', identity.isFallback && 'font-mono')}>
              {identity.name}
            </span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {profile.externalId && profile.externalId !== identity.name && (
                <IdChip label={t`ext`} value={profile.externalId} />
              )}
              {profile.id && profile.id !== identity.name && (
                <IdChip label={t`distinct`} value={profile.id}>
                  {profile.id.slice(0, 12)}…
                </IdChip>
              )}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 gap-8 text-right">
          <Stat label={t`events`} value={Number(profile.activity?.totalEvents ?? 0n)} />
          <Stat label={t`sessions`} value={Number(profile.activity?.sessions ?? 0n)} />
          <Stat label={t`pageviews`} value={Number(profile.activity?.pageviews ?? 0n)} />
        </div>
      </div>
      <ActivityMeta activity={{ ...profile.activity, firstSeen, lastSeen }} created={tsToDate(profile.createTime)} />
    </div>
  )
}

// A grey block centred in a line as tall as the text it stands for.
const TextPlaceholder = ({ line = 'h-4', block }: { line?: string; block: string }) => (
  <div className={cn('flex items-center', line)}>
    <Skeleton className={cn('rounded-sm bg-muted-foreground/15', block)} />
  </div>
)

// Sized and wrapped like a typical PersonHeader, so the tabs don't move when the person lands.
const PersonHeaderPlaceholder = () => (
  <div role="status" aria-label={t`Loading profile`} className="space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="flex min-w-0 grow basis-[15rem] items-start gap-3">
        <HeaderAvatar />
        <div className="min-w-0 space-y-1">
          <TextPlaceholder line="h-7" block="h-5 w-40" />
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <TextPlaceholder block="h-3 w-28" />
            <TextPlaceholder block="h-3 w-40" />
          </div>
        </div>
      </div>
      <div className="flex shrink-0 gap-8">
        {[t`events`, t`sessions`, t`pageviews`].map(stat => (
          <div key={stat} className="flex flex-col items-end">
            <TextPlaceholder line="h-8" block="h-6 w-12" />
            <p className="text-xs text-muted-foreground uppercase tracking-wider">{stat}</p>
          </div>
        ))}
      </div>
    </div>
    <div className="flex flex-wrap gap-x-5 gap-y-1">
      <TextPlaceholder block="h-3 w-32" />
      <TextPlaceholder block="h-3 w-36" />
      <TextPlaceholder block="h-3 w-36" />
      <TextPlaceholder block="h-3 w-28" />
      <TextPlaceholder block="h-3 w-20" />
    </div>
  </div>
)

const PersonShell = ({ profileId, base, children }: { profileId: string; base: string; children: ReactNode }) => {
  // Unwrapped, not suspended on: the tabs load by the id alone, and suspending here would hold them back.
  const profile = useAtomValue(unwrap(profileFamilyAtom(profileId)))
  if (profile === null) return <EmptyShell title={t`Profile`} id={profileId} message={t`No profile found`} />

  return (
    <Page header={profile ? <PersonHeader profile={profile} /> : <PersonHeaderPlaceholder />} title={t`Profile`}>
      <ShellTabs tabs={TABS} base={base} />
      {children}
    </Page>
  )
}

const VisitorShell = ({ visitorId, base, children }: { visitorId: string; base: string; children: ReactNode }) => {
  const { visitor, failed } = useAtomValue(visitorFamilyAtom(visitorId))
  const refresh = useSetAtom(visitorFamilyAtom(visitorId))

  const name = t`Cookieless visitor`
  if (!visitor && !failed) return <EmptyShell title={name} id={visitorId} message={t`No events for this visitor`} />

  const identity = { name, isFallback: false, avatarSeed: visitorId, avatarUrl: visitor?.avatarUrl }

  const header = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 grow basis-[15rem] items-start gap-3">
          <HeaderAvatar identity={identity} bot={visitor?.bot}>
            {visitor && <StatusDot lastSeen={visitor.lastSeen} />}
          </HeaderAvatar>
          <div className="min-w-0 space-y-1">
            <span className="block truncate text-xl">{name}</span>
            <div className="flex text-xs text-muted-foreground">
              <IdChip value={visitorId} />
            </div>
          </div>
        </div>
        {visitor && (
          <div className="flex shrink-0 gap-8 text-right">
            <Stat label={t`events`} value={Number(visitor.totalEvents)} />
            <Stat label={t`sessions`} value={visitor.sessions} />
          </div>
        )}
      </div>
      {failed && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Trans>Couldn't load this visitor's summary.</Trans>
          <Button variant="outline" size="sm" className="h-6 text-xs" onClick={() => refresh()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      )}
      {visitor && <ActivityMeta activity={visitor} />}
      <p className="text-xs text-muted-foreground">
        <Trans>One browser on one network, for one UTC day. May be more than one person.</Trans>
      </p>
    </div>
  )

  return (
    <Page header={header} title={name}>
      <ShellTabs tabs={VISITOR_TABS} base={base} />
      {children}
    </Page>
  )
}

const CrawlerShell = ({ crawlerId, base, children }: { crawlerId: string; base: string; children: ReactNode }) => {
  const { crawler, failed } = useAtomValue(crawlerFamilyAtom(crawlerId))
  const refresh = useSetAtom(crawlerFamilyAtom(crawlerId))

  if (!crawler && !failed) {
    return <EmptyShell title={t`Crawler`} id={crawlerId} message={t`No requests from this crawler`} />
  }

  const name = crawler?.name ?? t`Crawler`
  const identity = { name, isFallback: false, avatarSeed: crawlerId }

  const header = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 grow basis-[15rem] items-start gap-3">
          <HeaderAvatar identity={identity} bot />
          <div className="min-w-0 space-y-1">
            <span translate="no" className="block truncate text-xl">
              {name}
            </span>
            <div className="flex text-xs text-muted-foreground">
              <IdChip value={crawlerId} />
            </div>
          </div>
        </div>
        {crawler && (
          <div className="flex shrink-0 gap-8 text-right">
            <Stat label={t`requests`} value={Number(crawler.requests)} />
          </div>
        )}
      </div>
      {failed && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Trans>Couldn't load this crawler's summary.</Trans>
          <Button variant="outline" size="sm" className="h-6 text-xs" onClick={() => refresh()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      )}
      {crawler && (
        <ActivityMeta activity={crawler}>
          {crawler.company && (
            <Meta label={t`Company`}>
              <span translate="no">{crawler.company}</span>
            </Meta>
          )}
          {crawler.category && (
            <Meta label={t`Category`}>{propertyValueLabel(CRAWLER_CATEGORY_PROPERTY, crawler.category)}</Meta>
          )}
        </ActivityMeta>
      )}
      <p className="text-xs text-muted-foreground">
        <Trans>Requests your site's server reported for this crawler, one session per UTC day.</Trans>
      </p>
    </div>
  )

  return (
    <Page header={header} title={name}>
      <ShellTabs tabs={VISITOR_TABS} base={base} />
      {children}
    </Page>
  )
}

// Events and Sessions read by the route id alone, so a cookieless visitor and a crawler share the
// profile route.
const ProfileShell = ({ children }: { children: ReactNode }) => {
  const { profileId = '' } = useRouteParams<{ profileId: string }>()
  const [location] = useLocation()
  const prefix = useProjectPrefix()
  const base = `/profiles/${encodeURIComponent(profileId)}`

  if (!isCookielessId(profileId) && !isCrawlerId(profileId)) {
    // Keyed, or a tab keeps the last person's rows while the next one's load.
    return (
      <PersonShell key={profileId} profileId={profileId} base={base}>
        {children}
      </PersonShell>
    )
  }

  // Before the shells, so a redirect never waits on their read.
  const tail = tailOf(location, base)
  if (!VISITOR_TABS.some(t => isOnTab(tail, t.suffix))) return <Redirect to={`${prefix}${base}/events`} replace />
  if (isCrawlerId(profileId)) {
    return (
      <CrawlerShell crawlerId={profileId} base={base}>
        {children}
      </CrawlerShell>
    )
  }
  return (
    <VisitorShell visitorId={profileId} base={base}>
      {children}
    </VisitorShell>
  )
}

export default ProfileShell
