import { createClient } from '@connectrpc/connect'
import { atom } from 'jotai'
import { publicTransportAtom, transportAtom } from '@/network/transport'
import { AlertsService } from './genproto/dashboard/alerts/v1/alerts_pb'
import { AnnotationsService } from './genproto/dashboard/annotations/v1/annotations_pb'
import { BillingService } from './genproto/dashboard/billing/v1/billing_pb'
import { CustomersService } from './genproto/dashboard/customers/v1/customers_pb'
import { DashboardsService } from './genproto/dashboard/dashboards/v1/dashboards_pb'
import { IdeasService } from './genproto/dashboard/ideas/v1/ideas_pb'
import { InsightSharesService } from './genproto/dashboard/insightshares/v1/insightshares_pb'
import { MCPGrantsService } from './genproto/dashboard/mcpgrants/v1/mcpgrants_pb'
import { OrgsService } from './genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectsService } from './genproto/dashboard/projects/v1/projects_pb'
import { RecordingsService } from './genproto/dashboard/recordings/v1/recordings_pb'
import { TrackingHealthService } from './genproto/dashboard/trackinghealth/v1/tracking_health_pb'
import { UsageService } from './genproto/dashboard/usage/v1/usage_pb'
import { AuthService } from './genproto/public/auth/v1/auth_pb'
import { SharedDashboardsService } from './genproto/public/dashboards/v1/dashboards_pb'
import { ProtocolService } from './genproto/public/protocol/v1/protocol_pb'
import { ActivityService } from './genproto/shared/activity/v1/activity_pb'
import { FindingsService } from './genproto/shared/findings/v1/findings_pb'
import { GoalsService } from './genproto/shared/goals/v1/goals_pb'
import { InsightsService } from './genproto/shared/insights/v1/insights_pb'
import { ProfilesService } from './genproto/shared/profiles/v1/profiles_pb'
import { SavedEventsService } from './genproto/shared/savedevents/v1/savedevents_pb'

// Public (unauthenticated): every method is credential-free, and on the authenticated transport a
// 401 from CompleteOIDCSignIn would refresh-and-retry, replaying a single-use authorization code.
export const authRPCAtom = atom(get => createClient(AuthService, get(publicTransportAtom)))
// Shared dashboards are read by anonymous visitors: use the credential-free
// transport so a logged-in viewer's JWT is never attached to the public read path.
export const sharedDashboardsRPCAtom = atom(get => createClient(SharedDashboardsService, get(publicTransportAtom)))
// What the server can do, for the few questions that an older one would answer wrongly without a word.
export const protocolRPCAtom = atom(get => createClient(ProtocolService, get(publicTransportAtom)))

// Dashboard, org-scoped (JWT auth)
export const customersRPCAtom = atom(get => createClient(CustomersService, get(transportAtom)))
// JWT only, scoped to the person: the consent page and their app connections, across every org.
export const mcpGrantsRPCAtom = atom(get => createClient(MCPGrantsService, get(transportAtom)))
export const orgsRPCAtom = atom(get => createClient(OrgsService, get(transportAtom)))
export const projectsRPCAtom = atom(get => createClient(ProjectsService, get(transportAtom)))
// Org-scoped despite returning per-project cells: usage spans every project the org owns, so
// GetUsage takes an orgId in the message and no x-project-id header.
export const usageRPCAtom = atom(get => createClient(UsageService, get(transportAtom)))
// Org-scoped like usage: orgId in the message, no x-project-id header.
export const billingRPCAtom = atom(get => createClient(BillingService, get(transportAtom)))

// Dashboard, project-scoped (JWT auth + x-project-id header from projectHeaderAtom)
export const dashboardsRPCAtom = atom(get => createClient(DashboardsService, get(transportAtom)))
export const insightsRPCAtom = atom(get => createClient(InsightsService, get(transportAtom)))
// The links to single charts.
export const insightSharesRPCAtom = atom(get => createClient(InsightSharesService, get(transportAtom)))
export const findingsRPCAtom = atom(get => createClient(FindingsService, get(transportAtom)))
export const activityRPCAtom = atom(get => createClient(ActivityService, get(transportAtom)))
export const profilesRPCAtom = atom(get => createClient(ProfilesService, get(transportAtom)))
export const annotationsRPCAtom = atom(get => createClient(AnnotationsService, get(transportAtom)))
export const goalsRPCAtom = atom(get => createClient(GoalsService, get(transportAtom)))
export const savedEventsRPCAtom = atom(get => createClient(SavedEventsService, get(transportAtom)))
export const ideasRPCAtom = atom(get => createClient(IdeasService, get(transportAtom)))
// The caller's own choice about the project's alert emails.
export const alertsRPCAtom = atom(get => createClient(AlertsService, get(transportAtom)))
export const recordingsRPCAtom = atom(get => createClient(RecordingsService, get(transportAtom)))
export const trackingHealthRPCAtom = atom(get => createClient(TrackingHealthService, get(transportAtom)))
