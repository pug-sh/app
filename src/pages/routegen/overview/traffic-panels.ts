import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { AggregationType, SessionMetric } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { BreakdownPanelConfig } from './traffic-breakdown-panel'
import { SCREEN_NAME_PROPERTY } from './traffic-filters'
import type { NavKind } from './traffic-queries'

// The breakdown grid, per navigation event. Everything that differs between a web project and a
// mobile one is here: which dimension names a destination, and which properties the SDK fills.

// A footer names its count as the stat row does (traffic-panels.test.ts), so one number can't end up with two names on
// one screen.

const destinationTabs = (label: MessageDescriptor, property: string): BreakdownPanelConfig['tabs'] => [
  { id: 'pages', label, source: 'property', property, metric: AggregationType.TOTAL },
  { id: 'entry', label: msg`Entry`, source: 'session', metric: SessionMetric.ENTRY, property },
  { id: 'exit', label: msg`Exit`, source: 'session', metric: SessionMetric.EXIT, property },
]

// $pathname is the path alone, so a page groups across scheme, host and query string. A mobile route
// can't use it: attribution.Derive fills it only from a parseable http(s) URL with a host.
const PAGES_PANEL: BreakdownPanelConfig = {
  title: msg`Pages`,
  footer: msg`pageviews by page · sessions for entry / exit`,
  tabs: destinationTabs(msg`Pages`, '$pathname'),
}

const SCREENS_PANEL: BreakdownPanelConfig = {
  title: msg`Screens`,
  footer: msg`screen views by screen · sessions for entry / exit`,
  tabs: destinationTabs(msg`Screens`, SCREEN_NAME_PROPERTY),
}

// Sessions by their first page, which alone knows where a visit came from. On a multi-page site every later page's
// referrer is the site itself, which is blanked, and its address has no campaign. Counted per page view, anyone who opens
// a second page there would be under "(no referrer)" too.
//
// $referrerDomain is the referrer host, www-stripped and blanked on self-referral, not the raw,
// high-cardinality $referrer, which the backend promotes but deliberately never rolls up.
const SOURCES_PANEL: BreakdownPanelConfig = {
  title: msg`Sources`,
  footer: msg`sessions by the source they began with`,
  tabs: [
    {
      id: 'referrer',
      label: msg`Referrer`,
      source: 'session',
      metric: SessionMetric.SESSIONS,
      property: '$referrerDomain',
      valueKind: 'domain',
    },
    {
      id: 'source',
      label: msg`Source`,
      source: 'session',
      metric: SessionMetric.SESSIONS,
      property: '$utmSource',
      valueKind: 'source',
    },
    { id: 'medium', label: msg`Medium`, source: 'session', metric: SessionMetric.SESSIONS, property: '$utmMedium' },
    {
      id: 'campaign',
      label: msg`Campaign`,
      source: 'session',
      metric: SessionMetric.SESSIONS,
      property: '$utmCampaign',
    },
  ],
}

// No Referrer tab: a mobile referrer is the previous route, not a host. The UTMs come off the deep
// link that first opened the app and the SDK then stamps them on every later event, so this is
// install attribution: it names where a user came from originally, not activity in the window.
const APP_SOURCES_PANEL: BreakdownPanelConfig = {
  title: msg`Sources`,
  footer: msg`unique users by install campaign · first deep link, not this window`,
  tabs: [
    {
      id: 'source',
      label: msg`Source`,
      source: 'property',
      property: '$utmSource',
      metric: AggregationType.UNIQUE_USERS,
      valueKind: 'source',
    },
    {
      id: 'medium',
      label: msg`Medium`,
      source: 'property',
      property: '$utmMedium',
      metric: AggregationType.UNIQUE_USERS,
    },
    {
      id: 'campaign',
      label: msg`Campaign`,
      source: 'property',
      property: '$utmCampaign',
      metric: AggregationType.UNIQUE_USERS,
    },
  ],
}

const LOCATION_TABS = [
  {
    id: 'country',
    label: msg`Countries`,
    source: 'property',
    property: '$country',
    metric: AggregationType.UNIQUE_USERS,
    valueKind: 'country',
  },
  { id: 'region', label: msg`Regions`, source: 'property', property: '$region', metric: AggregationType.UNIQUE_USERS },
  { id: 'city', label: msg`Cities`, source: 'property', property: '$city', metric: AggregationType.UNIQUE_USERS },
] as const satisfies BreakdownPanelConfig['tabs']

const locationsPanel = (footer: MessageDescriptor): BreakdownPanelConfig => ({
  title: msg`Locations`,
  footer,
  tabs: LOCATION_TABS,
})

const DEVICES_PANEL: BreakdownPanelConfig = {
  title: msg`Devices`,
  footer: msg`unique visitors by device`,
  tabs: [
    {
      id: 'browser',
      label: msg`Browser`,
      source: 'property',
      property: '$browser',
      metric: AggregationType.UNIQUE_USERS,
      valueKind: 'browser',
    },
    {
      id: 'os',
      label: msg`OS`,
      source: 'property',
      property: '$os',
      metric: AggregationType.UNIQUE_USERS,
      valueKind: 'os',
    },
    {
      id: 'device',
      label: msg`Device`,
      source: 'property',
      property: '$device',
      metric: AggregationType.UNIQUE_USERS,
      valueKind: 'device',
    },
  ],
}

// No browser tab: a native app's User-Agent is its HTTP client's ("Dart/3.x (dart:io)"). $device is
// the name ingest gives the code an Android or iOS app sends as $deviceModel ("Galaxy S23 Ultra" for
// SM-S918B, "iPhone 16 Pro" for iPhone17,1), so it ranks devices as people read them.
const APP_DEVICES_PANEL: BreakdownPanelConfig = {
  title: msg`Devices`,
  footer: msg`unique users by device`,
  tabs: [
    {
      id: 'os',
      label: msg`OS`,
      source: 'property',
      property: '$os',
      metric: AggregationType.UNIQUE_USERS,
      valueKind: 'os',
    },
    {
      id: 'device',
      label: msg`Device`,
      source: 'property',
      property: '$device',
      metric: AggregationType.UNIQUE_USERS,
      valueKind: 'device',
    },
    {
      id: 'appVersion',
      label: msg`App version`,
      source: 'property',
      property: '$appVersion',
      metric: AggregationType.UNIQUE_USERS,
    },
  ],
}

const EVENTS_PANEL: BreakdownPanelConfig = {
  title: msg`Events`,
  footer: msg`across all events · click to open in Insights`,
  tabs: [{ id: 'events', label: msg`Events`, source: 'eventKind' }],
}

type TrafficPanels = {
  destinations: BreakdownPanelConfig
  sources: BreakdownPanelConfig
  locations: BreakdownPanelConfig
  devices: BreakdownPanelConfig
  events: BreakdownPanelConfig
  mapFooter: MessageDescriptor
}

// Module constants rather than a per-render build, so a panel's `config` prop keeps one identity and
// nothing downstream has to memoize it.
const PANELS_BY_NAV_KIND = {
  page_view: {
    destinations: PAGES_PANEL,
    sources: SOURCES_PANEL,
    locations: locationsPanel(msg`unique visitors by geography`),
    devices: DEVICES_PANEL,
    events: EVENTS_PANEL,
    mapFooter: msg`pageviews by country`,
  },
  screen_view: {
    destinations: SCREENS_PANEL,
    sources: APP_SOURCES_PANEL,
    locations: locationsPanel(msg`unique users by geography`),
    devices: APP_DEVICES_PANEL,
    events: EVENTS_PANEL,
    mapFooter: msg`screen views by country`,
  },
} as const satisfies Record<NavKind, TrafficPanels>

export const trafficPanels = (navKind: NavKind) => PANELS_BY_NAV_KIND[navKind]
