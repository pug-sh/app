import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { ErrorReason } from '@/api/genproto/common/errors/v1/errors_pb'
import { i18n } from './language'

// Null means no words here. Each group of them says why.
const REASON_MESSAGES: Partial<Record<string, MessageDescriptor | null>> = {
  PASSWORD_TOO_LONG: msg`This password is too long. Use a shorter one.`,
  SSO_REQUIRED: msg`This account signs in through SSO, so it can't have a password.`,

  ORG_NOT_FOUND: msg`We couldn't find this organization.`,
  ORG_NOT_A_MEMBER: msg`You're not a member of this organization.`,
  ORG_ADMIN_REQUIRED: msg`Only an admin can do this.`,
  ORG_ROLE_FORBIDDEN: msg`Your role doesn't allow this.`,
  ORG_UNSUPPORTED_ROLE: msg`This server doesn't support that role.`,
  ORG_CREATION_RESTRICTED: msg`Your company doesn't allow creating new organizations.`,
  ORG_MEMBER_NOT_FOUND: msg`This membership has already ended.`,
  ORG_MEMBER_ALREADY_EXISTS: msg`This person is already a member.`,
  ORG_CANNOT_REMOVE_SELF: msg`You can't remove yourself. Leave the organization instead.`,
  CANNOT_REMOVE_LAST_ADMIN: msg`An organization needs at least one admin. Make someone else an admin first.`,
  CANNOT_DEMOTE_LAST_ADMIN: msg`You can't demote the last admin.`,
  CANNOT_LEAVE_AS_LAST_MEMBER: msg`You can't leave while you're the only member.`,

  INVITATION_NOT_FOUND: msg`This invitation was revoked.`,
  INVITATION_NOT_PENDING: msg`This invitation was already accepted.`,
  INVITATION_ALREADY_PENDING: msg`This address already has an invitation.`,
  INVITATION_SEND_LIMIT: msg`This invitation was sent too many times today. Try again later.`,

  DOMAIN_INVALID: msg`Enter a domain name such as acme.com`,
  DOMAIN_NOT_FOUND: msg`This domain was removed.`,
  DOMAIN_LIMIT_REACHED: msg`An organization can add at most 10 domains.`,
  DOMAIN_NOT_VERIFIED: msg`Verify a domain first.`,
  DOMAIN_LOOKUP_FAILED: msg`We couldn't reach DNS to check the record. Try again in a minute.`,
  DOMAIN_SSO_NOT_SEEN: msg`Sign in once through SSO with an account on this domain before you require it.`,
  DOMAIN_SSO_CONNECTION_TAKEN: msg`Another SSO connection already signs in this domain.`,
  SSO_CONNECTIONS_DISABLED: msg`SSO connections aren't turned on for this server.`,
  SSO_CONNECTION_NOT_FOUND: msg`This SSO connection was removed.`,
  SSO_CONNECTION_LIMIT_REACHED: msg`An organization can add at most 10 SSO connections.`,
  SSO_CONNECTION_ISSUER_INVALID: msg`Enter the issuer's HTTPS URL exactly as its OpenID configuration names it, including any trailing slash.`,
  SSO_CONNECTION_DISCOVERY_FAILED: msg`We couldn't read the issuer's OpenID configuration. Check the issuer URL, and that it isn't on a private network.`,
  SSO_CONNECTION_SECRET_REQUIRED: msg`Enter the client secret again. The stored one can't be used.`,
  SSO_CONNECTION_GOOGLE_ISSUER: msg`Google needs no connection. Verify the domain, and people sign in with Google.`,

  PROJECT_NOT_FOUND: msg`This project was deleted.`,
  PROJECT_NAME_TAKEN: msg`A project with this name already exists.`,
  API_KEY_NOT_FOUND: msg`This API key was already revoked.`,

  // The app has no page for these yet.
  ENDPOINT_NOT_FOUND: null,
  ENDPOINT_LIMIT_REACHED: null,
  ENDPOINT_TAKEN: null,
  ENDPOINT_ADDRESS_INVALID: null,

  MCP_OAUTH_DISABLED: msg`This Pug server doesn't let apps connect.`,

  BILLING_UNAVAILABLE: msg`Payments aren't set up on this server.`,
  BILLING_NOT_PURCHASABLE: msg`This plan isn't available to buy.`,
  BILLING_NO_CUSTOMER: msg`This organization has no billing account yet.`,
  BILLING_PLAN_NOT_FOUND: msg`This plan no longer exists.`,
  BILLING_CHECKOUT_FAILED: msg`Your payment didn't go through, and nothing was charged.`,
  BILLING_CHECKOUT_NOT_FOR_ORG: msg`This checkout isn't for this organization.`,
  BILLING_CURRENCY_UNSUPPORTED: msg`Your payment went through, but we don't support its currency. Please contact support.`,
  BILLING_PRODUCT_UNMAPPED: msg`Your payment went through, but we couldn't match it to a plan. Please contact support.`,
  BILLING_TWO_LIVE_SUBSCRIPTIONS: msg`Your payment went through, but this organization already has a subscription. Please contact support.`,
  BILLING_SUBSCRIPTION_UNAPPLICABLE: msg`Your payment went through, but we couldn't apply your subscription. Please contact support.`,

  DASHBOARD_NOT_FOUND: msg`This dashboard was deleted.`,
  DASHBOARD_TILE_NOT_FOUND: msg`One of these tiles was deleted.`,
  DASHBOARD_TILE_NAME_CONFLICT: msg`Two tiles can't have the same name.`,
  DASHBOARD_TILE_LIMIT: msg`A dashboard holds at most 100 tiles.`,

  SHARE_PASSWORD_WRONG: msg`Wrong password. Try again.`,
  SHARE_UNLOCK_LIMIT: msg`Too many wrong passwords. Try again later.`,
  INSIGHT_SHARE_NOT_FOUND: msg`This link was deleted.`,
  INSIGHT_SHARE_LIMIT_REACHED: msg`A project can have at most 100 links to charts. Delete one to add another.`,

  QUERY_TOO_SLOW: msg`This query took too long. Pick a shorter time range or fewer breakdowns.`,
  QUERY_TOO_MUCH_MEMORY: msg`This query needs too much memory. Pick a shorter time range or fewer breakdowns.`,
  QUERY_OUT_OF_TIME: msg`This query didn't finish in time. Try again in a moment.`,
  TOO_MANY_QUERIES: msg`This project has too many queries running. Try again in a moment.`,
  INVALID_PAGE_TOKEN: msg`The list changed since it loaded. Retry reloads it from the top.`,
  INVALID_ACTIVITY_FILTER: msg`One of these filters isn't valid. Change it or remove it.`,
  INVALID_PROFILE_FILTER: msg`One of these filters isn't valid. Change it or remove it.`,
  INVALID_PROFILE_SORT: msg`Profiles can't be sorted by this property.`,

  ANNOTATION_NOT_FOUND: msg`This note was deleted.`,
  ANNOTATION_CHANGED: msg`This note changed since you opened it.`,
  ANNOTATION_NOT_EDITABLE: msg`Pug wrote this note. You can dismiss it, but not edit it.`,
  ANNOTATION_EMOJI_UNSUPPORTED: msg`Pug can't draw that emoji yet. Pick another one.`,
  ANNOTATION_RANGE_INVALID: msg`The end must be 1 minute to 400 days after the start.`,
  ANNOTATION_CHART_QUERY_INVALID: msg`This note can't be saved with its chart. Remove the chart, or use fewer events, filters or values in it.`,

  GOAL_NOT_FOUND: msg`This goal was removed.`,
  GOAL_CHANGED: msg`This goal changed since you opened it.`,
  GOAL_LIMIT_REACHED: msg`A project can have at most 3 goals.`,
  GOAL_NAME_TAKEN: msg`A goal with this name already exists.`,

  SAVED_EVENT_NOT_FOUND: msg`We couldn't find this saved event. It may have been deleted.`,
  SAVED_EVENT_DELETED: msg`A saved event in this chart was deleted. Pick another event in its place.`,
  SAVED_EVENT_CHANGED: msg`This saved event changed since you opened it.`,
  SAVED_EVENT_LIMIT_REACHED: msg`A project can have at most 50 saved events. Delete one to add another.`,
  SAVED_EVENT_NAME_TAKEN: msg`An event or another saved event already has this name.`,

  IDEA_NOT_FOUND: msg`This idea was deleted.`,
  IDEA_LIMIT_REACHED: msg`A project can have at most 50 ideas. Delete one to add another.`,

  RECORDING_NOT_FOUND: msg`We couldn't find this replay. It may be too short, not saved yet, or too old.`,
  RECORDING_STORAGE_NOT_CONFIGURED: msg`This server has no file storage for replays.`,

  DEADLINE_EXCEEDED: msg`The server took too long to answer. Try again in a moment.`,
  UNAVAILABLE: msg`The server isn't available right now. Try again in a few minutes.`,

  // Their text names something the app doesn't have: which domain, or what is wrong with the query, the goal's event, the
  // idea's or the saved event's.
  DOMAIN_VERIFICATION_FAILED: null,
  SSO_CONNECTION_IN_USE: null,
  INVALID_INSIGHT_QUERY: null,
  GOAL_EVENT_INVALID: null,
  IDEA_EVENT_INVALID: null,
  SAVED_EVENT_INVALID: null,

  // No more than the status code says.
  UNSPECIFIED: null,
  UNKNOWN: null,
  CANCELED: null,
  INVALID_ARGUMENT: null,
  NOT_FOUND: null,
  ALREADY_EXISTS: null,
  PERMISSION_DENIED: null,
  RESOURCE_EXHAUSTED: null,
  FAILED_PRECONDITION: null,
  ABORTED: null,
  OUT_OF_RANGE: null,
  UNIMPLEMENTED: null,
  INTERNAL: null,
  DATA_LOSS: null,
  UNAUTHENTICATED: null,

  // Handled by the screen that asks, often by its status code.
  INVALID_CREDENTIALS: null,
  INVALID_TOKEN: null,
  INVITATION_WRONG_EMAIL: null,
  OAUTH_PROVIDER_DISABLED: null,
  OAUTH_PROVIDER_UNAVAILABLE: null,
  OAUTH_CREDENTIAL_INVALID: null,
  SSO_CONNECTION_DOMAIN_MISMATCH: null,
  TURNSTILE_FAILED: null,
  TURNSTILE_UNAVAILABLE: null,
  MCP_CLIENT_INVALID: null,
  MCP_CLIENT_UNAVAILABLE: null,
  MCP_REDIRECT_NOT_LISTED: null,
  MCP_AUTHORIZATION_INVALID: null,
  MCP_GRANT_NOT_FOUND: null,
  MCP_NO_ORG: null,
  INVALID_TIMEZONE: null,
  DASHBOARD_CHANGED: null,
  SHARE_PASSWORD_REQUIRED: null,
  SHARE_DATES_FIXED: null,
  PROFILE_NOT_FOUND: null,
  FINDING_TOO_LARGE: null,

  // Never reach the dashboard: it sends no such request, or the server no longer gives the reason.
  INVALID_TILE_CONTENT: null,
  INVALID_TILE_POSITION: null,
  DASHBOARD_SHARED: null,
  DELETION_REQUEST_NOT_FOUND: null,
  IDENTIFY_TOO_LARGE: null,
  COOKIELESS_IDENTITY_UNAVAILABLE: null,
  CAMPAIGN_NOT_FOUND: null,
  CAMPAIGN_BEING_SENT: null,
  INVALID_NOTIFICATION_DATA: null,
  INVALID_AUDIENCE: null,
  AUDIENCE_NOT_FOUND: null,
  AUDIENCE_CHANGED: null,
  APP_CLAIM_INVALID_INPUT: null,
  APP_CLAIM_NOT_FOUND: null,
  APP_CLAIM_CONFLICT: null,
  APP_CLAIM_INVALID_STATE: null,
  EMAIL_PROVIDER_NOT_FOUND: null,
  EMAIL_PROVIDER_ENCRYPTION_KEY_MISSING: null,
  EMAIL_PROVIDER_SECRET_DECRYPT_FAILED: null,
  INVALID_EMAIL_PROVIDER_CONFIG: null,
  EMAIL_TEST_SEND_UNAVAILABLE: null,
  EMAIL_TEST_RECIPIENT_MISMATCH: null,
  PERSON_REQUIRED: null,
  MCP_APPROVAL_OUTDATED: null,
  ALERT_KIND_NOT_SENT: null,
  EMAIL_NOT_VERIFIED: null,
  RECORDING_UNAVAILABLE: null,
  RECORDING_REFUSED: null,
  RECORDING_BUDGET_EXHAUSTED: null,
} satisfies Record<keyof typeof ErrorReason, MessageDescriptor | null>

export const reasonMessage = (reason = '') => {
  const message = REASON_MESSAGES[reason]
  return message && i18n._(message)
}
