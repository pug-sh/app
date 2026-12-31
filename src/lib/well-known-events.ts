import { create, type DescField, type DescMessage, type JsonObject, ScalarType } from '@bufbuild/protobuf'
import { DurationSchema } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { AdImpressionPropertiesSchema, AdSpendPropertiesSchema } from '@/api/genproto/common/events/v1/ad_events_pb'
import {
  ApiKeyCreatedPropertiesSchema,
  ApiKeyRevokedPropertiesSchema,
} from '@/api/genproto/common/events/v1/api_events_pb'
import {
  AppCrashedPropertiesSchema,
  AppInstallPropertiesSchema,
  AppUpdatePropertiesSchema,
  FeatureUsedPropertiesSchema,
} from '@/api/genproto/common/events/v1/app_events_pb'
import {
  MfaDisabledPropertiesSchema,
  MfaEnabledPropertiesSchema,
  SigninPropertiesSchema,
  SignupPropertiesSchema,
} from '@/api/genproto/common/events/v1/auth_events_pb'
import {
  InvoiceFailedPropertiesSchema,
  InvoicePaidPropertiesSchema,
  PaymentFailedPropertiesSchema,
  PaymentMethodAddedPropertiesSchema,
  PaymentMethodRemovedPropertiesSchema,
  PaymentSucceededPropertiesSchema,
  RefundFailedPropertiesSchema,
  SubscriptionCanceledPropertiesSchema,
  SubscriptionChangedPropertiesSchema,
  SubscriptionPausedPropertiesSchema,
  SubscriptionRenewedPropertiesSchema,
  SubscriptionResumedPropertiesSchema,
  SubscriptionStartedPropertiesSchema,
  SubscriptionTrialWillEndPropertiesSchema,
  TrialConvertedPropertiesSchema,
  TrialStartedPropertiesSchema,
} from '@/api/genproto/common/events/v1/billing_events_pb'
import {
  ChatArchivedPropertiesSchema,
  ChatAttachmentDownloadedPropertiesSchema,
  ChatAttachmentUploadedPropertiesSchema,
  ChatCallJoinedPropertiesSchema,
  ChatCallLeftPropertiesSchema,
  ChatCallRecordingStartedPropertiesSchema,
  ChatCallScreenSharedPropertiesSchema,
  ChatCallStartedPropertiesSchema,
  ChatCreatedPropertiesSchema,
  ChatDeletedPropertiesSchema,
  ChatJoinedPropertiesSchema,
  ChatLeftPropertiesSchema,
  ChatMemberAddedPropertiesSchema,
  ChatMemberMutedPropertiesSchema,
  ChatMemberRemovedPropertiesSchema,
  ChatMemberRoleChangedPropertiesSchema,
  ChatMessageDeletedPropertiesSchema,
  ChatMessageEditedPropertiesSchema,
  ChatMessageFailedPropertiesSchema,
  ChatMessagePinnedPropertiesSchema,
  ChatMessageReadPropertiesSchema,
  ChatMessageReceivedPropertiesSchema,
  ChatMessageSentPropertiesSchema,
  ChatMessageUnpinnedPropertiesSchema,
  ChatReactionAddedPropertiesSchema,
  ChatReactionRemovedPropertiesSchema,
  ChatTypingStartedPropertiesSchema,
  ChatTypingStoppedPropertiesSchema,
  ChatUnarchivedPropertiesSchema,
  ChatUserBlockedPropertiesSchema,
} from '@/api/genproto/common/events/v1/chat_events_pb'
import {
  AddToCartPropertiesSchema,
  CartViewedPropertiesSchema,
  CheckoutStartedPropertiesSchema,
  CheckoutStepCompletedPropertiesSchema,
  CouponAppliedPropertiesSchema,
  CouponRemovedPropertiesSchema,
  OrderRefundedPropertiesSchema,
  ProductListViewedPropertiesSchema,
  ProductViewedPropertiesSchema,
  PurchasePropertiesSchema,
  RemoveFromCartPropertiesSchema,
  WishlistAddedPropertiesSchema,
  WishlistRemovedPropertiesSchema,
} from '@/api/genproto/common/events/v1/commerce_events_pb'
import {
  FilterAppliedPropertiesSchema,
  RecommendationClickedPropertiesSchema,
  RecommendationViewedPropertiesSchema,
  SearchPropertiesSchema,
  SearchResultClickedPropertiesSchema,
  SortChangedPropertiesSchema,
} from '@/api/genproto/common/events/v1/discovery_events_pb'
import { ErrorOccurredPropertiesSchema } from '@/api/genproto/common/events/v1/error_events_pb'
import {
  ExportCompletedPropertiesSchema,
  ExportStartedPropertiesSchema,
  FileDownloadedPropertiesSchema,
  FileUploadedPropertiesSchema,
} from '@/api/genproto/common/events/v1/file_events_pb'
import { FormStartPropertiesSchema, FormSubmitPropertiesSchema } from '@/api/genproto/common/events/v1/form_events_pb'
import {
  IntegrationConnectedPropertiesSchema,
  IntegrationDisconnectedPropertiesSchema,
} from '@/api/genproto/common/events/v1/integration_events_pb'
import {
  InviteAcceptedPropertiesSchema,
  InviteSentPropertiesSchema,
} from '@/api/genproto/common/events/v1/invitation_events_pb'
import {
  McpPromptUsedPropertiesSchema,
  McpResourceReadPropertiesSchema,
  McpToolCalledPropertiesSchema,
  McpToolsListedPropertiesSchema,
  McpUserInputRequestedPropertiesSchema,
} from '@/api/genproto/common/events/v1/mcp_events_pb'
import {
  AudioCompletedPropertiesSchema,
  AudioPausePropertiesSchema,
  AudioPlayPropertiesSchema,
  AudioSeekedPropertiesSchema,
  AudioStartedPropertiesSchema,
  VideoCompletedPropertiesSchema,
  VideoPausePropertiesSchema,
  VideoPlayPropertiesSchema,
  VideoSeekedPropertiesSchema,
  VideoStartedPropertiesSchema,
} from '@/api/genproto/common/events/v1/media_events_pb'
import {
  ClickPropertiesSchema,
  DeadClickPropertiesSchema,
  RageClickPropertiesSchema,
  ScreenViewPropertiesSchema,
  ScrollPropertiesSchema,
} from '@/api/genproto/common/events/v1/navigation_events_pb'
import {
  NotificationClickedPropertiesSchema,
  NotificationDismissedPropertiesSchema,
  NotificationReceivedPropertiesSchema,
} from '@/api/genproto/common/events/v1/notification_events_pb'
import { SharePropertiesSchema } from '@/api/genproto/common/events/v1/social_events_pb'
import {
  FeedbackSubmittedPropertiesSchema,
  HelpArticleViewedPropertiesSchema,
  NpsSubmittedPropertiesSchema,
  SupportChatStartedPropertiesSchema,
  SupportTicketCreatedPropertiesSchema,
  SupportTicketResolvedPropertiesSchema,
  SurveyCompletedPropertiesSchema,
  SurveyStartedPropertiesSchema,
} from '@/api/genproto/common/events/v1/support_events_pb'
import {
  WorkspaceCreatedPropertiesSchema,
  WorkspaceDeletedPropertiesSchema,
  WorkspaceJoinedPropertiesSchema,
  WorkspaceRoleChangedPropertiesSchema,
  WorkspaceSettingsUpdatedPropertiesSchema,
} from '@/api/genproto/common/events/v1/workspace_events_pb'
import { PropertyKeyMetaSchema, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { resolveKind } from '@/lib/event-aliases'
import { formatSentMoney } from '@/lib/format'
import { formatPercent } from '@/lib/intl'
import { structGet, structToEntries } from '@/lib/struct'

type Formatter = (props: JsonObject | undefined) => string | null

// --- Formatting helpers ------------------------------------------------------

const fmtField =
  (key: string): Formatter =>
  p =>
    structGet(p, key) || null

const fmtAmount: Formatter = p => {
  const v = structGet(p, 'amount')
  if (!v) return null
  return formatSentMoney(v, structGet(p, 'currency'))
}

const fmtMedia =
  (idKey: string): Formatter =>
  p => {
    const id = structGet(p, idKey)
    if (!id) return null
    // position is a google.protobuf.Duration, whose wire encoding is "1.5s" (per the options.proto contract)
    const pos = structGet(p, 'position')
    if (!pos) return id
    const n = Number(pos.replace(/s$/, ''))
    if (isNaN(n)) {
      if (import.meta.env.DEV) console.warn(`fmtMedia: Duration "${pos}" does not match canonical "<n>s" format`)
      return `${id} @ ${pos}`
    }
    return `${id} @ ${Math.floor(n / 60)}:${Math.floor(n % 60)
      .toString()
      .padStart(2, '0')}`
  }

const fmtCampaign: Formatter = p => {
  const cid = structGet(p, 'campaign_id')
  const type = structGet(p, 'notification_type')
  if (!cid && !type) return null
  return [cid, type].filter(Boolean).join(' · ')
}

const pickEntries = (props: JsonObject | undefined, keys: string[]): [string, string][] =>
  keys.flatMap(k => {
    const v = structGet(props, k)
    return v !== undefined && v !== '' ? [[k, v] as [string, string]] : []
  })

// Join what each part says with a separator: a middle dot ("billing" and "high"), unless the caller passes another,
// such as the arrow between two versions. A part is a key, or a formatter of its own where one key can't say it, such
// as an amount with its currency. A part that says nothing is left out.
const fmtJoin =
  (parts: (string | Formatter)[], sep = ' · '): Formatter =>
  p => {
    const vals = parts.map(part => (typeof part === 'string' ? structGet(p, part) : part(p))).filter(Boolean)
    return vals.length ? vals.join(sep) : null
  }

// First non-empty field among keys (e.g. product_name, falling back to product_id).
const fmtFirst =
  (...keys: string[]): Formatter =>
  p => {
    for (const k of keys) {
      const v = structGet(p, k)
      if (v) return v
    }
    return null
  }

// Formats a google.protobuf.Duration ("90s", "1.5s") as "m:ss" or "h:mm:ss".
const fmtDur = (raw: string | undefined) => {
  if (!raw) return null
  const n = Number(raw.replace(/s$/, ''))
  if (Number.isNaN(n)) return raw
  const ss = String(Math.floor(n % 60)).padStart(2, '0')
  const m = Math.floor(n / 60) % 60
  const h = Math.floor(n / 3600)
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

const fmtAmountReason: Formatter = p => {
  const amt = fmtAmount(p)
  const reason = structGet(p, 'reason')
  if (!amt && !reason) return null
  return [amt, reason].filter(Boolean).join(' · ')
}

// A plan by its name, and by its id where the event sends no name, as the billing card reads it. A kind that sends
// both lists both among its headlines, so the id the summary skips never follows it as a property of its own.
const fmtPlan = fmtFirst('plan_name', 'plan_id')

// --- Well-known event registry -----------------------------------------------

// Curated subset of event kinds with custom inline headlines. Other kinds
// fall through to generic custom-property rendering; expand this map as
// new headlines are designed.
const WELL_KNOWN: Record<string, { schema: DescMessage; headlines: string[]; format?: Formatter }> = {
  // navigation / interactions
  click: { schema: ClickPropertiesSchema, headlines: ['text'], format: fmtField('text') },
  rage_click: {
    schema: RageClickPropertiesSchema,
    headlines: ['element', 'click_count'],
    format: p => {
      const el = structGet(p, 'element')
      if (!el) return null
      const count = structGet(p, 'click_count')
      return count ? `${el} ×${count}` : el
    },
  },
  dead_click: { schema: DeadClickPropertiesSchema, headlines: ['element'], format: fmtField('element') },
  scroll: {
    schema: ScrollPropertiesSchema,
    headlines: ['percent'],
    format: p => {
      const percent = Number.parseFloat(structGet(p, 'percent') ?? '')
      return Number.isNaN(percent) ? null : formatPercent(percent)
    },
  },

  // discovery
  search: { schema: SearchPropertiesSchema, headlines: ['query'], format: fmtField('query') },

  // commerce
  product_viewed: {
    schema: ProductViewedPropertiesSchema,
    headlines: ['product_name', 'product_id'],
    format: p => structGet(p, 'product_name') || structGet(p, 'product_id') || null,
  },
  add_to_cart: {
    schema: AddToCartPropertiesSchema,
    headlines: ['product_id', 'price'],
    format: p => {
      const pid = structGet(p, 'product_id')
      const price = structGet(p, 'price')
      const money = price ? formatSentMoney(price, structGet(p, 'currency')) : null
      if (!pid && !money) return null
      return [pid, money].filter(Boolean).join(' · ')
    },
  },
  checkout_started: {
    schema: CheckoutStartedPropertiesSchema,
    headlines: ['amount', 'currency'],
    format: fmtAmount,
  },
  checkout_step_completed: {
    schema: CheckoutStepCompletedPropertiesSchema,
    headlines: ['step'],
    format: fmtField('step'),
  },
  purchase: { schema: PurchasePropertiesSchema, headlines: ['amount', 'currency'], format: fmtAmount },

  // billing
  subscription_started: {
    schema: SubscriptionStartedPropertiesSchema,
    headlines: ['plan_name', 'plan_id', 'amount'],
    format: fmtJoin([fmtPlan, fmtAmount]),
  },
  payment_succeeded: {
    schema: PaymentSucceededPropertiesSchema,
    headlines: ['plan_name', 'plan_id', 'amount', 'currency'],
    format: fmtJoin([fmtPlan, fmtAmount]),
  },
  payment_failed: {
    schema: PaymentFailedPropertiesSchema,
    headlines: ['plan_name', 'plan_id', 'amount', 'reason'],
    format: fmtJoin([fmtPlan, fmtAmount, 'reason']),
  },

  // forms
  form_start: { schema: FormStartPropertiesSchema, headlines: ['form_name'], format: fmtField('form_name') },
  form_submit: { schema: FormSubmitPropertiesSchema, headlines: ['form_name'], format: fmtField('form_name') },

  // notifications
  notification_received: {
    schema: NotificationReceivedPropertiesSchema,
    headlines: ['notification_type', 'campaign_id'],
    format: p => {
      const type = structGet(p, 'notification_type')
      const cid = structGet(p, 'campaign_id')
      if (!type && !cid) return null
      return [type, cid].filter(Boolean).join(' · ')
    },
  },
  notification_clicked: {
    schema: NotificationClickedPropertiesSchema,
    headlines: ['campaign_id', 'notification_type'],
    format: fmtCampaign,
  },
  notification_dismissed: {
    schema: NotificationDismissedPropertiesSchema,
    headlines: ['campaign_id', 'notification_type'],
    format: fmtCampaign,
  },

  // media
  video_play: { schema: VideoPlayPropertiesSchema, headlines: ['video_id', 'position'], format: fmtMedia('video_id') },
  video_pause: {
    schema: VideoPausePropertiesSchema,
    headlines: ['video_id', 'position'],
    format: fmtMedia('video_id'),
  },
  audio_play: { schema: AudioPlayPropertiesSchema, headlines: ['audio_id', 'position'], format: fmtMedia('audio_id') },
  audio_pause: {
    schema: AudioPausePropertiesSchema,
    headlines: ['audio_id', 'position'],
    format: fmtMedia('audio_id'),
  },

  // errors
  error_occurred: {
    schema: ErrorOccurredPropertiesSchema,
    headlines: ['error_code'],
    format: fmtField('error_code'),
  },

  // api
  api_key_created: { schema: ApiKeyCreatedPropertiesSchema, headlines: ['name'], format: fmtField('name') },
  api_key_revoked: { schema: ApiKeyRevokedPropertiesSchema, headlines: ['name'], format: fmtField('name') },

  // app lifecycle
  app_install: { schema: AppInstallPropertiesSchema, headlines: ['app_version'], format: fmtField('app_version') },
  app_update: {
    schema: AppUpdatePropertiesSchema,
    headlines: ['previous_version', 'app_version'],
    format: fmtJoin(['previous_version', 'app_version'], ' → '),
  },
  app_crashed: { schema: AppCrashedPropertiesSchema, headlines: ['error_message'], format: fmtField('error_message') },
  feature_used: {
    schema: FeatureUsedPropertiesSchema,
    headlines: ['feature_name', 'feature_id'],
    format: fmtFirst('feature_name', 'feature_id'),
  },

  // auth
  signup: { schema: SignupPropertiesSchema, headlines: ['method'], format: fmtField('method') },
  signin: { schema: SigninPropertiesSchema, headlines: ['method'], format: fmtField('method') },
  mfa_enabled: { schema: MfaEnabledPropertiesSchema, headlines: ['method'], format: fmtField('method') },
  mfa_disabled: { schema: MfaDisabledPropertiesSchema, headlines: ['method'], format: fmtField('method') },

  // social
  share: {
    schema: SharePropertiesSchema,
    headlines: ['content_type', 'method'],
    format: p => {
      const type = structGet(p, 'content_type')
      const method = structGet(p, 'method')
      if (!method) return type || null
      return type ? t`${type} via ${method}` : t`via ${method}`
    },
  },

  // billing (additional)
  subscription_changed: {
    schema: SubscriptionChangedPropertiesSchema,
    headlines: ['previous_plan_name', 'previous_plan_id', 'new_plan_name', 'new_plan_id'],
    format: fmtJoin(
      [fmtFirst('previous_plan_name', 'previous_plan_id'), fmtFirst('new_plan_name', 'new_plan_id')],
      ' → ',
    ),
  },
  subscription_canceled: {
    schema: SubscriptionCanceledPropertiesSchema,
    headlines: ['plan_name', 'plan_id', 'reason'],
    format: fmtJoin([fmtPlan, 'reason']),
  },
  subscription_renewed: {
    schema: SubscriptionRenewedPropertiesSchema,
    headlines: ['plan_name', 'plan_id', 'amount'],
    format: fmtJoin([fmtPlan, fmtAmount]),
  },
  subscription_paused: {
    schema: SubscriptionPausedPropertiesSchema,
    headlines: ['plan_name', 'plan_id', 'reason'],
    format: fmtJoin([fmtPlan, 'reason']),
  },
  subscription_resumed: {
    schema: SubscriptionResumedPropertiesSchema,
    headlines: ['plan_name', 'plan_id'],
    format: fmtPlan,
  },
  subscription_trial_will_end: {
    schema: SubscriptionTrialWillEndPropertiesSchema,
    headlines: ['plan_name', 'plan_id'],
    format: fmtPlan,
  },
  invoice_paid: {
    schema: InvoicePaidPropertiesSchema,
    headlines: ['plan_name', 'plan_id', 'amount', 'currency'],
    format: fmtJoin([fmtPlan, fmtAmount]),
  },
  invoice_failed: {
    schema: InvoiceFailedPropertiesSchema,
    headlines: ['plan_name', 'plan_id', 'amount', 'reason'],
    format: fmtJoin([fmtPlan, fmtAmount, 'reason']),
  },
  payment_method_added: {
    schema: PaymentMethodAddedPropertiesSchema,
    headlines: ['payment_method_type'],
    format: fmtField('payment_method_type'),
  },
  payment_method_removed: {
    schema: PaymentMethodRemovedPropertiesSchema,
    headlines: ['payment_method_type'],
    format: fmtField('payment_method_type'),
  },
  trial_started: { schema: TrialStartedPropertiesSchema, headlines: ['plan_name', 'plan_id'], format: fmtPlan },
  trial_converted: {
    schema: TrialConvertedPropertiesSchema,
    headlines: ['plan_name', 'plan_id', 'amount'],
    format: fmtJoin([fmtPlan, fmtAmount]),
  },
  refund_failed: { schema: RefundFailedPropertiesSchema, headlines: ['amount', 'reason'], format: fmtAmountReason },

  // chat
  chat_created: {
    schema: ChatCreatedPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_joined: {
    schema: ChatJoinedPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_left: {
    schema: ChatLeftPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_deleted: {
    schema: ChatDeletedPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_archived: {
    schema: ChatArchivedPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_unarchived: {
    schema: ChatUnarchivedPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_member_added: { schema: ChatMemberAddedPropertiesSchema, headlines: ['role'], format: fmtField('role') },
  chat_member_removed: { schema: ChatMemberRemovedPropertiesSchema, headlines: ['reason'], format: fmtField('reason') },
  chat_member_role_changed: {
    schema: ChatMemberRoleChangedPropertiesSchema,
    headlines: ['previous_role', 'new_role'],
    format: fmtJoin(['previous_role', 'new_role'], ' → '),
  },
  chat_message_sent: {
    schema: ChatMessageSentPropertiesSchema,
    headlines: ['message_type'],
    format: fmtField('message_type'),
  },
  chat_message_received: {
    schema: ChatMessageReceivedPropertiesSchema,
    headlines: ['message_type'],
    format: fmtField('message_type'),
  },
  chat_message_failed: { schema: ChatMessageFailedPropertiesSchema, headlines: ['reason'], format: fmtField('reason') },
  chat_message_read: {
    schema: ChatMessageReadPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_message_deleted: {
    schema: ChatMessageDeletedPropertiesSchema,
    headlines: ['reason'],
    format: fmtField('reason'),
  },
  chat_message_edited: {
    schema: ChatMessageEditedPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_message_pinned: {
    schema: ChatMessagePinnedPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_message_unpinned: {
    schema: ChatMessageUnpinnedPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_typing_started: {
    schema: ChatTypingStartedPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_typing_stopped: {
    schema: ChatTypingStoppedPropertiesSchema,
    headlines: ['conversation_type'],
    format: fmtField('conversation_type'),
  },
  chat_attachment_uploaded: {
    schema: ChatAttachmentUploadedPropertiesSchema,
    headlines: ['attachment_type'],
    format: fmtField('attachment_type'),
  },
  chat_attachment_downloaded: {
    schema: ChatAttachmentDownloadedPropertiesSchema,
    headlines: ['attachment_type'],
    format: fmtField('attachment_type'),
  },
  chat_call_started: {
    schema: ChatCallStartedPropertiesSchema,
    headlines: ['call_type'],
    format: fmtField('call_type'),
  },
  chat_call_joined: { schema: ChatCallJoinedPropertiesSchema, headlines: ['call_type'], format: fmtField('call_type') },
  chat_call_left: {
    schema: ChatCallLeftPropertiesSchema,
    headlines: ['call_type', 'duration'],
    format: p => {
      const type = structGet(p, 'call_type')
      const dur = fmtDur(structGet(p, 'duration'))
      if (!type && !dur) return null
      return [type, dur].filter(Boolean).join(' · ')
    },
  },
  chat_call_screen_shared: {
    schema: ChatCallScreenSharedPropertiesSchema,
    headlines: ['call_id'],
    format: fmtField('call_id'),
  },
  chat_call_recording_started: {
    schema: ChatCallRecordingStartedPropertiesSchema,
    headlines: ['call_id'],
    format: fmtField('call_id'),
  },
  chat_member_muted: {
    schema: ChatMemberMutedPropertiesSchema,
    headlines: ['mute_duration'],
    format: p => fmtDur(structGet(p, 'mute_duration')),
  },
  chat_user_blocked: { schema: ChatUserBlockedPropertiesSchema, headlines: ['user_id'], format: fmtField('user_id') },
  chat_reaction_added: {
    schema: ChatReactionAddedPropertiesSchema,
    headlines: ['reaction'],
    format: fmtField('reaction'),
  },
  chat_reaction_removed: {
    schema: ChatReactionRemovedPropertiesSchema,
    headlines: ['reaction'],
    format: fmtField('reaction'),
  },

  // commerce (additional)
  product_list_viewed: {
    schema: ProductListViewedPropertiesSchema,
    headlines: ['list_name', 'list_id'],
    format: fmtFirst('list_name', 'list_id'),
  },
  remove_from_cart: {
    schema: RemoveFromCartPropertiesSchema,
    headlines: ['product_id', 'price'],
    format: p => {
      const pid = structGet(p, 'product_id')
      const price = structGet(p, 'price')
      const money = price ? formatSentMoney(price, structGet(p, 'currency')) : null
      if (!pid && !money) return null
      return [pid, money].filter(Boolean).join(' · ')
    },
  },
  cart_viewed: { schema: CartViewedPropertiesSchema, headlines: ['amount', 'currency'], format: fmtAmount },
  wishlist_added: { schema: WishlistAddedPropertiesSchema, headlines: ['product_id'], format: fmtField('product_id') },
  wishlist_removed: {
    schema: WishlistRemovedPropertiesSchema,
    headlines: ['product_id'],
    format: fmtField('product_id'),
  },
  coupon_applied: {
    schema: CouponAppliedPropertiesSchema,
    headlines: ['coupon_code'],
    format: fmtField('coupon_code'),
  },
  coupon_removed: {
    schema: CouponRemovedPropertiesSchema,
    headlines: ['coupon_code'],
    format: fmtField('coupon_code'),
  },
  order_refunded: { schema: OrderRefundedPropertiesSchema, headlines: ['amount', 'reason'], format: fmtAmountReason },

  // discovery (additional)
  search_result_clicked: {
    schema: SearchResultClickedPropertiesSchema,
    headlines: ['query'],
    format: fmtField('query'),
  },
  recommendation_viewed: {
    schema: RecommendationViewedPropertiesSchema,
    headlines: ['item_id'],
    format: fmtField('item_id'),
  },
  recommendation_clicked: {
    schema: RecommendationClickedPropertiesSchema,
    headlines: ['item_id'],
    format: fmtField('item_id'),
  },
  filter_applied: {
    schema: FilterAppliedPropertiesSchema,
    headlines: ['key', 'value'],
    format: fmtJoin(['key', 'value'], ': '),
  },
  sort_changed: {
    schema: SortChangedPropertiesSchema,
    headlines: ['key', 'direction'],
    format: fmtJoin(['key', 'direction']),
  },

  // files
  file_uploaded: { schema: FileUploadedPropertiesSchema, headlines: ['file_name'], format: fmtField('file_name') },
  file_downloaded: {
    schema: FileDownloadedPropertiesSchema,
    headlines: ['file_name'],
    format: fmtField('file_name'),
  },
  export_started: {
    schema: ExportStartedPropertiesSchema,
    headlines: ['export_type'],
    format: fmtField('export_type'),
  },
  export_completed: {
    schema: ExportCompletedPropertiesSchema,
    headlines: ['export_type'],
    format: fmtField('export_type'),
  },

  // integrations
  integration_connected: {
    schema: IntegrationConnectedPropertiesSchema,
    headlines: ['integration_type'],
    format: fmtField('integration_type'),
  },
  integration_disconnected: {
    schema: IntegrationDisconnectedPropertiesSchema,
    headlines: ['integration_type', 'reason'],
    format: fmtJoin(['integration_type', 'reason']),
  },

  // AI assistants
  mcp_tool_called: {
    schema: McpToolCalledPropertiesSchema,
    headlines: ['tool_name', 'error_type', 'user_action'],
    format: fmtJoin(['tool_name', 'error_type', 'user_action']),
  },
  mcp_tools_listed: { schema: McpToolsListedPropertiesSchema, headlines: ['tool_count'] },
  mcp_resource_read: {
    schema: McpResourceReadPropertiesSchema,
    headlines: ['resource_name', 'error_type'],
    format: fmtJoin(['resource_name', 'error_type']),
  },
  mcp_prompt_used: {
    schema: McpPromptUsedPropertiesSchema,
    headlines: ['prompt_name'],
    format: fmtField('prompt_name'),
  },
  mcp_user_input_requested: {
    schema: McpUserInputRequestedPropertiesSchema,
    headlines: ['tool_name'],
    format: fmtField('tool_name'),
  },

  // invitations
  invite_sent: { schema: InviteSentPropertiesSchema, headlines: ['invitee_email'], format: fmtField('invitee_email') },
  invite_accepted: {
    schema: InviteAcceptedPropertiesSchema,
    headlines: ['invitee_email'],
    format: fmtField('invitee_email'),
  },

  // media (additional)
  video_started: { schema: VideoStartedPropertiesSchema, headlines: ['video_id'], format: fmtField('video_id') },
  video_seeked: { schema: VideoSeekedPropertiesSchema, headlines: ['video_id'], format: fmtField('video_id') },
  video_completed: { schema: VideoCompletedPropertiesSchema, headlines: ['video_id'], format: fmtField('video_id') },
  audio_started: { schema: AudioStartedPropertiesSchema, headlines: ['audio_id'], format: fmtField('audio_id') },
  audio_seeked: { schema: AudioSeekedPropertiesSchema, headlines: ['audio_id'], format: fmtField('audio_id') },
  audio_completed: { schema: AudioCompletedPropertiesSchema, headlines: ['audio_id'], format: fmtField('audio_id') },

  // navigation (additional)
  screen_view: { schema: ScreenViewPropertiesSchema, headlines: ['screen_name'], format: fmtField('screen_name') },

  // support
  feedback_submitted: {
    schema: FeedbackSubmittedPropertiesSchema,
    headlines: ['comment', 'category'],
    format: fmtFirst('comment', 'category'),
  },
  nps_submitted: { schema: NpsSubmittedPropertiesSchema, headlines: ['score'], format: fmtField('score') },
  survey_started: { schema: SurveyStartedPropertiesSchema, headlines: ['survey_id'], format: fmtField('survey_id') },
  survey_completed: {
    schema: SurveyCompletedPropertiesSchema,
    headlines: ['survey_id'],
    format: fmtField('survey_id'),
  },
  support_ticket_created: {
    schema: SupportTicketCreatedPropertiesSchema,
    headlines: ['category', 'priority'],
    format: fmtJoin(['category', 'priority']),
  },
  support_ticket_resolved: {
    schema: SupportTicketResolvedPropertiesSchema,
    headlines: ['resolution', 'ticket_id'],
    format: fmtFirst('resolution', 'ticket_id'),
  },
  support_chat_started: {
    schema: SupportChatStartedPropertiesSchema,
    headlines: ['topic', 'conversation_id'],
    format: fmtFirst('topic', 'conversation_id'),
  },
  help_article_viewed: {
    schema: HelpArticleViewedPropertiesSchema,
    headlines: ['article_title', 'article_id'],
    format: fmtFirst('article_title', 'article_id'),
  },

  // workspace
  workspace_created: {
    schema: WorkspaceCreatedPropertiesSchema,
    headlines: ['workspace_name'],
    format: fmtField('workspace_name'),
  },
  workspace_joined: { schema: WorkspaceJoinedPropertiesSchema, headlines: ['role'], format: fmtField('role') },
  workspace_deleted: { schema: WorkspaceDeletedPropertiesSchema, headlines: ['reason'], format: fmtField('reason') },
  workspace_role_changed: {
    schema: WorkspaceRoleChangedPropertiesSchema,
    headlines: ['previous_role', 'new_role'],
    format: fmtJoin(['previous_role', 'new_role'], ' → '),
  },
  workspace_settings_updated: {
    schema: WorkspaceSettingsUpdatedPropertiesSchema,
    headlines: ['setting'],
    format: fmtField('setting'),
  },

  // ads
  ad_spend: {
    schema: AdSpendPropertiesSchema,
    headlines: ['campaign', 'amount', 'currency'],
    format: fmtJoin(['campaign', fmtAmount]),
  },
  ad_impression: {
    schema: AdImpressionPropertiesSchema,
    headlines: ['format', 'amount', 'currency'],
    format: fmtJoin(['format', fmtAmount]),
  },
}

// Pre-compute field names and lookup sets per kind: schemas are static
const fieldCache = new Map(
  Object.entries(WELL_KNOWN).map(([kind, { schema, headlines }]) => {
    const fields = schema.fields.map(f => f.name)
    // Each field's other spellings, to its proto name: its JSON name and its TypeScript name, the same camelCase today.
    const aliases = new Map(
      schema.fields.flatMap(f =>
        [f.jsonName, f.localName].filter(other => other !== f.name).map(other => [other, f.name] as const),
      ),
    )
    return [kind, { schema, fields, headlineSet: new Set(headlines), aliases }] as const
  }),
)

if (import.meta.env.DEV) {
  for (const [kind, { schema, headlines }] of Object.entries(WELL_KNOWN)) {
    try {
      const fieldNames = new Set(schema.fields.map(f => f.name))
      for (const h of headlines) {
        if (!fieldNames.has(h)) console.error(`well-known-events: "${kind}" headline "${h}" not in schema`)
      }
    } catch (e) {
      console.error(`well-known-events: failed to validate "${kind}":`, e)
    }
  }
}

/**
 * An event's custom properties with each of its kind's fields under the field's proto name. The SDKs send a field
 * under its JSON name (`screenName` for `screen_name`) and ingest stores keys as sent, so a field arrives under either.
 * Where both carry a value, the camelCase one is the field. `sentKey` gives the key a field came under: the one to
 * show, and the one filters use.
 */
export const withProtoNames = (kind: string, customProperties: JsonObject | undefined) => {
  const sent = new Map<string, string>()
  const sentKey = (name: string) => sent.get(name) ?? name
  const aliases = fieldCache.get(resolveKind(kind))?.aliases
  if (!aliases || !customProperties) return { props: customProperties, sentKey }
  const props = { ...customProperties }
  for (const [alias, name] of aliases) {
    // The camelCase spelling wins when it carries a value; an absent or empty one leaves the proto name's.
    if (!structGet(props, alias)) continue
    props[name] = props[alias]
    sent.set(name, alias)
  }
  return { props, sentKey }
}

// The fields among keys that carry a value, each under the key it was sent with.
const pickFields = (props: JsonObject | undefined, keys: string[], sentKey: (name: string) => string) =>
  pickEntries(props, keys).map(([key, value]): [string, string] => [sentKey(key), value])

// Every key a kind's fields can sit under on this event: their proto names, and the other spelling of each field
// that came that way. Anything else is the customer's own.
const fieldKeysOf = (fields: string[], sentKey: (name: string) => string) =>
  new Set([...fields, ...fields.map(sentKey)])

/** Split custom properties into well-known schema fields vs extra custom fields. */
export const partitionEventProps = (kind: string, customProperties: JsonObject | undefined) => {
  const cached = fieldCache.get(resolveKind(kind))
  if (!cached) {
    return { schemaProps: [] as [string, string][], extraProps: structToEntries(customProperties) }
  }
  const { props, sentKey } = withProtoNames(kind, customProperties)
  const fieldKeys = fieldKeysOf(cached.fields, sentKey)
  const schemaProps = pickFields(props, cached.fields, sentKey)
  const extraProps = structToEntries(customProperties).filter(([k]) => !fieldKeys.has(k))
  return { schemaProps, extraProps }
}

/** Whether Pug knows the kind's fields, so that anything else on the event is the customer's own. */
export const hasEventSchema = (kind: string) => fieldCache.has(resolveKind(kind))

const STORED_AS: Partial<Record<ScalarType, PropertyValueType>> = {
  [ScalarType.STRING]: PropertyValueType.STRING,
  [ScalarType.INT32]: PropertyValueType.INTEGER,
  [ScalarType.INT64]: PropertyValueType.INTEGER,
  [ScalarType.DOUBLE]: PropertyValueType.FLOAT,
  [ScalarType.BOOL]: PropertyValueType.BOOLEAN,
}

// The server keeps a duration as a number of seconds.
const storedAs = ({ scalar, message }: DescField) => {
  if (message?.typeName === DurationSchema.typeName) return PropertyValueType.FLOAT
  return (scalar && STORED_AS[scalar]) || PropertyValueType.OTHER
}

/** The properties a standard event will bring, under the names the SDKs send. None for any other name. */
export const standardProperties = (kind: string) =>
  (fieldCache.get(kind)?.schema.fields ?? []).map(field =>
    create(PropertyKeyMetaSchema, { name: field.jsonName, valueType: storedAs(field) }),
  )

// --- Auto-property headlines -------------------------------------------------
// Kinds whose inline summary lives in an auto-property ($-prefixed) rather than
// custom props (e.g. page_view's meaning is its $url). Keyed by canonical kind.
const AUTO_HEADLINE: Record<string, string> = { page_view: '$url', crawler_request: '$url' }

const fmtUrl = (raw: string) => {
  try {
    const u = new URL(raw)
    return u.pathname + u.search
  } catch {
    return raw
  }
}

/**
 * Resolve inline display props for an event row.
 * Returns a formatted headline (or null), raw headline pairs (for tooltips),
 * and remaining non-headline properties capped for inline display.
 */
export const resolveInlineProps = (
  kind: string,
  customProperties: JsonObject | undefined,
  autoProperties?: JsonObject | undefined,
) => {
  const canonical = resolveKind(kind)
  const entry = WELL_KNOWN[canonical]
  const cached = fieldCache.get(canonical)
  const headlineFields = entry?.headlines ?? []
  const { props, sentKey } = withProtoNames(canonical, customProperties)

  // Always resolve raw headline pairs (used for tooltips); formatted headline takes display priority
  let headlinePairs = pickFields(props, headlineFields, sentKey)
  let headline = entry?.format?.(props) ?? null

  // Fallback: kinds whose summary lives in an auto-property (page_view's is its $url)
  if (!headline && headlinePairs.length === 0) {
    const autoKey = AUTO_HEADLINE[canonical]
    const autoVal = autoKey ? structGet(autoProperties, autoKey) : undefined
    if (autoKey && autoVal) {
      headline = fmtUrl(autoVal)
      headlinePairs = [[autoKey, autoVal] as [string, string]]
    }
  }

  const customEntries = structToEntries(customProperties)
  const hasHeadline = headline || headlinePairs.length > 0

  let remaining: [string, string][]
  if (cached) {
    const wellKnown = pickFields(
      props,
      cached.fields.filter(k => !cached.headlineSet.has(k)),
      sentKey,
    )
    const fieldKeys = fieldKeysOf(cached.fields, sentKey)
    const extras = customEntries.filter(([k]) => !fieldKeys.has(k))
    remaining = [...wellKnown, ...extras]
  } else {
    remaining = customEntries
  }

  // Show fewer extra props when a headline already occupies visual space
  return {
    headline,
    headlinePairs,
    props: remaining.slice(0, hasHeadline ? 2 : 3),
  }
}
