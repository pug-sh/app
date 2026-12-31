import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

// What each of Pug's standard events means, for somebody who picks one before it has come in. In the order of the docs'
// page on them, which says more. A test holds the list equal to the kinds in the protos.
const MEANINGS: Record<string, MessageDescriptor> = {
  // Commerce
  product_viewed: msg`A product's detail page or sheet was shown.`,
  product_list_viewed: msg`A list of products was shown: a category, a collection or search results.`,
  add_to_cart: msg`A product went into the cart.`,
  remove_from_cart: msg`A product came out of the cart.`,
  cart_viewed: msg`The cart was opened.`,
  wishlist_added: msg`A product was saved to a wishlist.`,
  wishlist_removed: msg`A product was taken off a wishlist.`,
  coupon_applied: msg`A coupon was accepted on a cart.`,
  coupon_removed: msg`A coupon came off a cart.`,
  checkout_started: msg`Checkout began.`,
  checkout_step_completed: msg`A checkout step was finished, such as shipping or payment.`,
  purchase: msg`An order was completed.`,
  order_refunded: msg`An order was refunded, in full or in part.`,

  // Signing in
  signup: msg`An account was created.`,
  signin: msg`Someone signed in.`,
  signout: msg`Someone signed out.`,
  email_verified: msg`An email address was confirmed.`,
  password_reset_requested: msg`A password reset was asked for.`,
  password_reset_completed: msg`A new password was set through a reset.`,
  mfa_enabled: msg`Signing in with a second factor was turned on.`,
  mfa_disabled: msg`Signing in with a second factor was turned off.`,

  // Apps
  app_open: msg`The app came to the foreground: launched, or brought back.`,
  app_close: msg`The app left the foreground.`,
  app_install: msg`The app launched for the first time on a device.`,
  app_update: msg`The app launched for the first time after an update.`,
  app_backgrounded: msg`The app went to the background.`,
  app_foregrounded: msg`The app came back from the background.`,
  app_crashed: msg`The app crashed.`,
  screen_view: msg`A screen of the app was shown.`,
  feature_used: msg`A feature was used.`,

  // Billing
  subscription_started: msg`A subscription began, paid from the start or right after a trial.`,
  subscription_changed: msg`A subscription moved to another plan.`,
  subscription_canceled: msg`A subscription was canceled.`,
  subscription_renewed: msg`A subscription was renewed for another period.`,
  subscription_paused: msg`A subscription was paused.`,
  subscription_resumed: msg`A paused subscription was resumed.`,
  subscription_trial_will_end: msg`A trial ends soon.`,
  trial_started: msg`A free trial began.`,
  trial_converted: msg`A trial turned into a paid subscription.`,
  invoice_paid: msg`An invoice was paid.`,
  invoice_failed: msg`The payment of an invoice failed.`,
  payment_succeeded: msg`A payment went through.`,
  payment_failed: msg`A payment was declined or failed.`,
  payment_method_added: msg`A card or another payment method was saved.`,
  payment_method_removed: msg`A saved payment method was removed.`,
  refund_failed: msg`A refund couldn't be issued.`,

  // Ads
  ad_spend: msg`What an ad campaign cost on one day.`,
  ad_impression: msg`An ad was shown to someone.`,

  // Chat
  chat_created: msg`A conversation was created.`,
  chat_joined: msg`Someone joined a conversation.`,
  chat_left: msg`Someone left a conversation.`,
  chat_deleted: msg`A conversation was deleted.`,
  chat_archived: msg`A conversation was archived.`,
  chat_unarchived: msg`An archived conversation was restored.`,
  chat_member_added: msg`Someone was added to a conversation by another member.`,
  chat_member_removed: msg`Someone was removed from a conversation by another member.`,
  chat_member_role_changed: msg`A member's role in a conversation changed.`,
  chat_member_muted: msg`A member of a conversation was muted.`,
  chat_user_blocked: msg`Someone blocked another person.`,
  chat_message_sent: msg`A message was sent.`,
  chat_message_received: msg`A message reached the device of someone it was sent to.`,
  chat_message_failed: msg`A message couldn't be sent.`,
  chat_message_read: msg`A message was read.`,
  chat_message_deleted: msg`A message was deleted.`,
  chat_message_edited: msg`A message was edited.`,
  chat_message_pinned: msg`A message was pinned.`,
  chat_message_unpinned: msg`A message was unpinned.`,
  chat_typing_started: msg`Someone started typing.`,
  chat_typing_stopped: msg`Someone stopped typing, or sent the message.`,
  chat_attachment_uploaded: msg`A file was attached to a conversation.`,
  chat_attachment_downloaded: msg`An attachment was downloaded or opened.`,
  chat_call_started: msg`A call began in a conversation.`,
  chat_call_joined: msg`Someone joined a call.`,
  chat_call_left: msg`Someone left a call.`,
  chat_call_screen_shared: msg`Someone began to share their screen on a call.`,
  chat_call_recording_started: msg`The recording of a call began.`,
  chat_reaction_added: msg`A reaction was added to a message.`,
  chat_reaction_removed: msg`A reaction was taken off a message.`,

  // Search and lists
  search: msg`A search was run.`,
  search_result_clicked: msg`A search result was opened.`,
  recommendation_viewed: msg`A recommendation was shown.`,
  recommendation_clicked: msg`A recommendation was opened.`,
  filter_applied: msg`A filter was applied to a list or to search results.`,
  sort_changed: msg`The order of a list was changed.`,

  // Errors
  error_occurred: msg`An error happened in the code.`,

  // Files
  file_uploaded: msg`A file was uploaded.`,
  file_downloaded: msg`A file was downloaded.`,
  export_started: msg`A data export began.`,
  export_completed: msg`A data export finished and is ready.`,

  // Forms
  form_start: msg`Someone began to fill in a form.`,
  form_submit: msg`A form was submitted.`,

  // Integrations
  integration_connected: msg`An integration with another service was connected.`,
  integration_disconnected: msg`An integration with another service was disconnected.`,

  // Invitations
  invite_sent: msg`An invitation was sent.`,
  invite_accepted: msg`An invitation was accepted.`,

  // MCP servers
  mcp_tool_called: msg`An assistant called a tool of your MCP server, whether it worked or not.`,
  mcp_tools_listed: msg`An assistant asked which tools your MCP server has.`,
  mcp_resource_read: msg`An assistant read something from your MCP server, such as a file or a page.`,
  mcp_prompt_used: msg`Someone picked a ready-made prompt of your MCP server.`,
  mcp_user_input_requested: msg`A tool of your MCP server asked the person something before it went on.`,

  // Video and audio
  video_started: msg`A video played for the first time in a session.`,
  video_play: msg`A paused video went on.`,
  video_pause: msg`A video was paused.`,
  video_seeked: msg`The viewer jumped to another place in a video.`,
  video_completed: msg`A video played to the end.`,
  audio_started: msg`Audio played for the first time in a session.`,
  audio_play: msg`Paused audio went on.`,
  audio_pause: msg`Audio was paused.`,
  audio_seeked: msg`The listener jumped to another place in a track.`,
  audio_completed: msg`Audio played to the end.`,

  // Pages
  page_view: msg`A page was shown.`,
  click: msg`Something on a page was clicked.`,
  rage_click: msg`Someone clicked the same spot several times in quick succession.`,
  dead_click: msg`A click after which nothing happened on the page.`,
  scroll: msg`A page or a screen was scrolled further than before.`,

  // Notifications
  notification_received: msg`A notification reached the device or the inbox.`,
  notification_clicked: msg`A notification was opened.`,
  notification_dismissed: msg`A notification was dismissed without being opened.`,

  // Sharing
  share: msg`Something was shared out of the product, such as a link or a post.`,

  // Feedback and support
  feedback_submitted: msg`Feedback was sent.`,
  nps_submitted: msg`Someone said how likely they are to recommend the product.`,
  survey_started: msg`Someone began a survey.`,
  survey_completed: msg`Someone finished a survey.`,
  support_ticket_created: msg`A support ticket was opened.`,
  support_ticket_resolved: msg`A support ticket was resolved.`,
  support_chat_started: msg`A live chat with support began.`,
  help_article_viewed: msg`A help article was opened.`,

  // Workspaces
  workspace_created: msg`A workspace was created.`,
  workspace_joined: msg`Someone joined a workspace.`,
  workspace_deleted: msg`A workspace was deleted.`,
  workspace_role_changed: msg`A member's role in a workspace changed.`,
  workspace_settings_updated: msg`A setting of a workspace was changed.`,

  // API keys
  api_key_created: msg`An API key was created.`,
  api_key_revoked: msg`An API key was revoked.`,
}

export const STANDARD_EVENTS = Object.entries(MEANINGS).map(([name, meaning]) => ({ name, meaning }))
