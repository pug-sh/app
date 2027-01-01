import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

// What people do in each of Pug's standard events, as somebody who runs a shop would call it. A name and never a part of
// a sentence: it stands large on the Ideas page, in its narrow lists, and on the button of a new idea that picks it. It
// reads like a button's label. What happens to people is what they have or get, as with a payment. In the order of
// lib/standard-events.ts.
export const IN_WORDS: Record<string, MessageDescriptor> = {
  // Commerce
  product_viewed: msg`Look at a product`,
  product_list_viewed: msg`Look through a product list`,
  add_to_cart: msg`Put something in the cart`,
  remove_from_cart: msg`Take something out of the cart`,
  cart_viewed: msg`Look at the cart`,
  wishlist_added: msg`Save something to the wishlist`,
  wishlist_removed: msg`Take something off the wishlist`,
  coupon_applied: msg`Use a coupon`,
  coupon_removed: msg`Remove a coupon`,
  checkout_started: msg`Start the checkout`,
  checkout_step_completed: msg`Finish a checkout step`,
  purchase: msg`Place an order`,
  order_refunded: msg`Get an order refunded`,

  // Signing in
  signup: msg`Create an account`,
  signin: msg({ message: 'Sign in', context: 'what people do' }),
  signout: msg({ message: 'Sign out', context: 'what people do' }),
  email_verified: msg`Confirm an email address`,
  password_reset_requested: msg`Ask for a new password`,
  password_reset_completed: msg`Set a new password`,
  mfa_enabled: msg`Turn on two-step sign-in`,
  mfa_disabled: msg`Turn off two-step sign-in`,

  // Apps
  app_open: msg`Open the app`,
  app_close: msg`Close the app`,
  app_install: msg`Install the app`,
  app_update: msg`Update the app`,
  app_backgrounded: msg`Switch away from the app`,
  app_foregrounded: msg`Switch back to the app`,
  app_crashed: msg`Have the app crash`,
  screen_view: msg`Look at a screen of the app`,
  feature_used: msg`Use a feature`,

  // Billing
  subscription_started: msg`Start a subscription`,
  subscription_changed: msg`Switch to another plan`,
  subscription_canceled: msg`Cancel a subscription`,
  subscription_renewed: msg`Renew a subscription`,
  subscription_paused: msg`Pause a subscription`,
  subscription_resumed: msg`Resume a subscription`,
  subscription_trial_will_end: msg`Have a free trial that ends soon`,
  trial_started: msg`Start a free trial`,
  trial_converted: msg`Subscribe after a free trial`,
  invoice_paid: msg`Pay an invoice`,
  invoice_failed: msg`Have an invoice payment fail`,
  payment_succeeded: msg`Make a payment`,
  payment_failed: msg`Have a payment declined`,
  payment_method_added: msg`Save a payment method`,
  payment_method_removed: msg`Remove a payment method`,
  refund_failed: msg`Have a refund fail`,

  // Ads
  ad_spend: msg`Spend money on ads`,
  ad_impression: msg`See an ad`,

  // Chat
  chat_created: msg`Start a conversation`,
  chat_joined: msg`Join a conversation`,
  chat_left: msg`Leave a conversation`,
  chat_deleted: msg`Delete a conversation`,
  chat_archived: msg`Archive a conversation`,
  chat_unarchived: msg`Restore an archived conversation`,
  chat_member_added: msg`Add someone to a conversation`,
  chat_member_removed: msg`Remove someone from a conversation`,
  chat_member_role_changed: msg`Change someone's role in a conversation`,
  chat_member_muted: msg`Mute someone in a conversation`,
  chat_user_blocked: msg`Block someone`,
  chat_message_sent: msg`Send a message`,
  chat_message_received: msg`Get a message`,
  chat_message_failed: msg`Have a message fail to send`,
  chat_message_read: msg`Read a message`,
  chat_message_deleted: msg`Delete a message`,
  chat_message_edited: msg`Edit a message`,
  chat_message_pinned: msg`Pin a message`,
  chat_message_unpinned: msg`Unpin a message`,
  chat_typing_started: msg`Start typing a message`,
  chat_typing_stopped: msg`Stop typing a message`,
  chat_attachment_uploaded: msg`Attach a file to a conversation`,
  chat_attachment_downloaded: msg`Open a file from a conversation`,
  chat_call_started: msg`Start a call`,
  chat_call_joined: msg`Join a call`,
  chat_call_left: msg`Leave a call`,
  chat_call_screen_shared: msg`Share the screen on a call`,
  chat_call_recording_started: msg`Record a call`,
  chat_reaction_added: msg`React to a message`,
  chat_reaction_removed: msg`Take back a reaction`,

  // Search and lists
  search: msg({ message: 'Search', context: 'what people do' }),
  search_result_clicked: msg`Click a search result`,
  recommendation_viewed: msg`See a recommendation`,
  recommendation_clicked: msg`Click a recommendation`,
  filter_applied: msg`Filter a list`,
  sort_changed: msg`Sort a list`,

  // Errors
  error_occurred: msg`Run into an error`,

  // Files
  file_uploaded: msg`Upload a file`,
  file_downloaded: msg`Download a file`,
  export_started: msg`Start a data export`,
  export_completed: msg`Finish a data export`,

  // Forms
  form_start: msg`Start filling in a form`,
  form_submit: msg`Send a form`,

  // Integrations
  integration_connected: msg`Connect another service`,
  integration_disconnected: msg`Disconnect another service`,

  // Invitations
  invite_sent: msg`Invite someone`,
  invite_accepted: msg`Accept an invitation`,

  // MCP servers
  mcp_tool_called: msg`Have an AI assistant use a tool`,
  mcp_tools_listed: msg`Have an AI assistant look at the tools`,
  mcp_resource_read: msg`Have an AI assistant read something`,
  mcp_prompt_used: msg`Pick a ready-made prompt`,
  mcp_user_input_requested: msg`Get a question from a tool`,

  // Video and audio
  video_started: msg`Watch a video`,
  video_play: msg`Go on with a paused video`,
  video_pause: msg`Pause a video`,
  video_seeked: msg`Jump to another place in a video`,
  video_completed: msg`Watch a video to the end`,
  audio_started: msg`Listen to an audio track`,
  audio_play: msg`Go on with a paused audio track`,
  audio_pause: msg`Pause an audio track`,
  audio_seeked: msg`Jump to another place in an audio track`,
  audio_completed: msg`Listen to an audio track to the end`,

  // Pages
  page_view: msg`Open a page`,
  click: msg`Click something`,
  rage_click: msg`Click the same spot again and again`,
  dead_click: msg`Click something that does nothing`,
  scroll: msg`Scroll further down`,

  // Notifications
  notification_received: msg`Get a notification`,
  notification_clicked: msg`Open a notification`,
  notification_dismissed: msg`Dismiss a notification`,

  // Sharing
  share: msg`Share something`,

  // Feedback and support
  feedback_submitted: msg`Send feedback`,
  nps_submitted: msg`Say whether they'd recommend you`,
  survey_started: msg`Start answering a survey`,
  survey_completed: msg`Finish a survey`,
  support_ticket_created: msg`Open a support ticket`,
  support_ticket_resolved: msg`Have a support ticket resolved`,
  support_chat_started: msg`Start a chat with support`,
  help_article_viewed: msg`Read a help article`,

  // Workspaces
  workspace_created: msg`Create a workspace`,
  workspace_joined: msg`Join a workspace`,
  workspace_deleted: msg`Delete a workspace`,
  workspace_role_changed: msg`Change someone's role in a workspace`,
  workspace_settings_updated: msg`Change a workspace's settings`,

  // API keys
  api_key_created: msg`Create an API key`,
  api_key_revoked: msg`Revoke an API key`,
}
