import { getOption, hasOption } from '@bufbuild/protobuf'
import { file_common_events_v1_ad_events } from '@/api/genproto/common/events/v1/ad_events_pb'
import { file_common_events_v1_api_events } from '@/api/genproto/common/events/v1/api_events_pb'
import { file_common_events_v1_app_events } from '@/api/genproto/common/events/v1/app_events_pb'
import { file_common_events_v1_auth_events } from '@/api/genproto/common/events/v1/auth_events_pb'
import { file_common_events_v1_billing_events } from '@/api/genproto/common/events/v1/billing_events_pb'
import { file_common_events_v1_chat_events } from '@/api/genproto/common/events/v1/chat_events_pb'
import { file_common_events_v1_commerce_events } from '@/api/genproto/common/events/v1/commerce_events_pb'
import { file_common_events_v1_discovery_events } from '@/api/genproto/common/events/v1/discovery_events_pb'
import { file_common_events_v1_error_events } from '@/api/genproto/common/events/v1/error_events_pb'
import { file_common_events_v1_file_events } from '@/api/genproto/common/events/v1/file_events_pb'
import { file_common_events_v1_form_events } from '@/api/genproto/common/events/v1/form_events_pb'
import { file_common_events_v1_integration_events } from '@/api/genproto/common/events/v1/integration_events_pb'
import { file_common_events_v1_invitation_events } from '@/api/genproto/common/events/v1/invitation_events_pb'
import { file_common_events_v1_mcp_events } from '@/api/genproto/common/events/v1/mcp_events_pb'
import { file_common_events_v1_media_events } from '@/api/genproto/common/events/v1/media_events_pb'
import { file_common_events_v1_navigation_events } from '@/api/genproto/common/events/v1/navigation_events_pb'
import { file_common_events_v1_notification_events } from '@/api/genproto/common/events/v1/notification_events_pb'
import { kind as kindOption } from '@/api/genproto/common/events/v1/options_pb'
import { file_common_events_v1_social_events } from '@/api/genproto/common/events/v1/social_events_pb'
import { file_common_events_v1_support_events } from '@/api/genproto/common/events/v1/support_events_pb'
import { file_common_events_v1_workspace_events } from '@/api/genproto/common/events/v1/workspace_events_pb'
import { resolveKind } from '@/lib/event-aliases'

// The protos group the well-known kinds into families, a file each: `add_to_cart` is defined in commerce_events.proto.
// A file new to the protos fails `every-kind-draws.test.ts` until it is listed here and its family has an icon.
export const EVENT_FAMILY_FILES = {
  ad: file_common_events_v1_ad_events,
  api: file_common_events_v1_api_events,
  app: file_common_events_v1_app_events,
  auth: file_common_events_v1_auth_events,
  billing: file_common_events_v1_billing_events,
  chat: file_common_events_v1_chat_events,
  commerce: file_common_events_v1_commerce_events,
  discovery: file_common_events_v1_discovery_events,
  error: file_common_events_v1_error_events,
  file: file_common_events_v1_file_events,
  form: file_common_events_v1_form_events,
  integration: file_common_events_v1_integration_events,
  invitation: file_common_events_v1_invitation_events,
  mcp: file_common_events_v1_mcp_events,
  media: file_common_events_v1_media_events,
  navigation: file_common_events_v1_navigation_events,
  notification: file_common_events_v1_notification_events,
  social: file_common_events_v1_social_events,
  support: file_common_events_v1_support_events,
  workspace: file_common_events_v1_workspace_events,
}

export type EventFamily = keyof typeof EVENT_FAMILY_FILES

// Each kind's family, read off the kind option on its properties message, as the test reads every kind.
const FAMILIES = new Map(
  Object.entries(EVENT_FAMILY_FILES).flatMap(([family, file]) =>
    file.messages
      .filter(message => hasOption(message, kindOption))
      .map(message => [getOption(message, kindOption), family as EventFamily] as const),
  ),
)

/** The family of the well-known kind a name stands for, or nothing for a kind of the customer's own. */
export const familyOf = (kind: string) => FAMILIES.get(resolveKind(kind))
