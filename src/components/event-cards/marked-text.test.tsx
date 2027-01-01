import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'
import { RowCard } from './peek'
import { originCard, propertiesCard } from './sections'

const APP = { $appName: 'Pug TV', $appVersion: '2.4.0', $appBuild: '112', $deviceType: 'tv' }
const MONEY = { amount: 49, currency: 'USD' }

// Events whose cards take turns at each text of ours, by what they send.
const EVENTS: [kind: string, custom?: Record<string, string | number | boolean>, auto?: Record<string, string>][] = [
  ['app_open'],
  ['app_close'],
  ['app_backgrounded'],
  ['app_foregrounded'],
  ['app_open', {}, APP],
  ['app_close', {}, APP],
  ['app_backgrounded', {}, APP],
  ['app_foregrounded', {}, APP],
  ['wishlist_added', { product_name: 'Bed' }],
  ['wishlist_removed', { product_name: 'Bed' }],
  ['cart_viewed', { item_count: 2 }],
  ['cart_viewed', MONEY],
  ['checkout_started', { item_count: 1 }],
  ['checkout_started', MONEY],
  ['checkout_step_completed', { step: 'payment', step_index: 1 }],
  ['purchase', { ...MONEY, payment_method: 'paypal' }],
  ['order_refunded', { ...MONEY, reason: 'changed_mind' }],
  ['coupon_applied', { coupon_code: 'GOODBOY', discount_amount: 15, currency: 'USD' }],
  ['coupon_removed', { coupon_code: 'GOODBOY' }],
  ['coupon_removed', { coupon_code: 'GOODBOY', reason: 'expired' }],
  ['product_list_viewed', { list_name: 'Treats', item_count: 7, category: 'food' }],
  ['search_result_clicked', { index: 2 }],
  ['recommendation_clicked', { index: 5, source: 'homepage' }],
  ['sort_changed', { key: 'price', direction: 'asc' }],
  ['sort_changed', { key: 'price', direction: 'desc' }],
  ['video_started', { video_id: 'v' }],
  ['video_play', { video_id: 'v' }],
  ['video_play', { position: '12s' }],
  ['video_pause', { video_id: 'v' }],
  ['video_pause', { position: '12s' }],
  ['video_seeked', { video_id: 'v' }],
  ['video_seeked', { from_position: '12s', to_position: '65s' }],
  ['video_seeked', { from_position: '65s', to_position: '12s' }],
  ['video_completed', { video_id: 'v' }],
  ['audio_completed', { audio_id: 'a' }],
  ['scroll', { percent: 63, scroll_y: 3150 }],
  ['rage_click', { x: 1, y: 1, element: 'button', click_count: 5 }],
  ['dead_click', { x: 1, y: 1, element: 'button' }],
  ['form_start', { form_name: 'pupdates' }],
  ['form_submit', { form_name: 'pupdates' }],
  ['error_occurred', { message: 'Oops', unhandled: true }],
  ['error_occurred', { message: 'Oops', unhandled: false }],
  ['error_occurred', { message: 'Oops', severity: 'warning' }],
  ['app_crashed', { error_message: 'Oops' }],
  ['notification_received', { campaign_id: 'c' }],
  ['notification_clicked', { notification_type: 'push' }],
  ['notification_dismissed', { notification_type: 'in-app' }],
  ['notification_dismissed', { notification_type: 'email' }],
  ['notification_dismissed', { notification_type: 'sms' }],
  ['notification_dismissed', { notification_type: 'carrier_pigeon' }],
  ['nps_submitted', { score: 6 }],
  ['nps_submitted', { score: 8 }],
  ['nps_submitted', { score: 10 }],
  ['app_install', { app_version: '2.2.1-beta' }],
  ['app_install', { app_version: '2.2.1', install_source: 'app_store' }],
  ['app_update', { app_version: '2.2.1', previous_version: '2.1.0' }],
  ['app_update', { previous_version: '2.1.0' }],
  ['payment_failed', { ...MONEY, reason: 'card_declined' }],
  ['subscription_started', { plan_name: 'Pro' }],
  ['chat_message_sent', { message_type: 'image', conversation_type: 'dm', character_count: 42, attachment_count: 1 }],
  ['chat_message_sent', { conversation_type: 'group', thread_id: 't' }],
  ['chat_message_sent', { conversation_type: 'group', thread_id: 't', parent_message_id: 'm' }],
  ['chat_message_read', { conversation_type: 'group', thread_id: 't' }],
  ['chat_message_sent', { message_type: 'poll', thread_id: 't' }],
  ['chat_message_sent', { message_type: 'poll', thread_id: 't', parent_message_id: 'm' }],
  ['chat_message_read', { message_type: 'poll', thread_id: 't' }],
  ['chat_reaction_added', { reaction: ':tada:' }],
  ['chat_reaction_removed', { reaction: ':tada:' }],
  ['chat_typing_started', { conversation_type: 'channel' }],
  ['chat_typing_stopped', { conversation_type: 'broadcast' }],
  ...['chat_created', 'chat_joined', 'chat_left', 'chat_deleted', 'chat_archived', 'chat_unarchived'].map(
    (kind): [string, Record<string, number>] => [kind, { participant_count: 5 }],
  ),
  ['chat_member_added', { role: 'admin' }],
  ['chat_member_removed', { reason: 'spam' }],
  ['chat_member_role_changed', { new_role: 'admin' }],
  ['workspace_role_changed', { previous_role: 'viewer', new_role: 'admin' }],
  ['chat_member_muted', { mute_duration: '28800s' }],
  ['chat_member_muted'],
  ['chat_call_started', { call_type: 'audio' }],
  ['chat_call_joined', { call_type: 'video' }],
  ['chat_call_left', { call_type: 'screen_share' }],
  ['chat_call_left', { duration: '754s' }],
  ['chat_user_blocked', { user_id: 'u-1' }],
  ['chat_call_recording_started'],
  ['file_uploaded', { file_name: 'invoice', size_bytes: 512 }],
  ['file_downloaded', { file_type: 'image/svg+xml', size_bytes: 640_000 }],
  ['file_downloaded', { file_type: 'application/vnd.ms-excel', size_bytes: 2_400_000 }],
  ['chat_attachment_uploaded', { size_bytes: 5e9 }],
  ['export_started', { export_type: 'csv' }],
  ['export_completed', { size_bytes: 5e12 }],
  ...['signup', 'signin', 'signout', 'email_verified', 'password_reset_requested', 'password_reset_completed'].map(
    (kind): [string] => [kind],
  ),
  ['signin', { method: 'google' }],
  ['signin', { method: 'sms' }],
  ['signin', { method: 'copy_link' }],
  ['share', { content_type: 'article', method: 'whatsapp' }],
  ['share', { method: 'sms' }],
  ['share', { method: 'copy_link' }],
  ['workspace_created', { workspace_name: 'Pug' }],
  ['workspace_joined', { role: 'admin' }],
  ['workspace_deleted', { reason: 'unused' }],
  ['workspace_settings_updated', { setting: 'billing_email' }],
  ['invite_sent', { role: 'admin' }],
  ['invite_sent', { invitee_email: 'ada@example.com' }],
  ['invite_accepted', { role: 'admin' }],
  ['invite_accepted', { invitee_email: 'ada@example.com' }],
  ['integration_connected', { integration_type: 'github' }],
  ['integration_disconnected', { integration_type: 'github', reason: 'token_expired' }],
  ['api_key_created', { scope: 'write' }],
  ['api_key_revoked', { name: 'CI' }],
  ['api_key_revoked', { name: 'CI', reason: 'leaked' }],
  ...['totp', 'sms', 'email', 'webauthn', 'backup_codes'].map((method): [string, Record<string, string>] => [
    'mfa_enabled',
    { method },
  ]),
  ['mfa_disabled', { method: 'totp' }],
  ['mfa_disabled', { method: 'carrier_pigeon' }],
  ['payment_method_added', { payment_method_type: 'card' }],
  ['payment_method_removed', { payment_method_type: 'card' }],
  ['support_ticket_created', { priority: 'urgent' }],
  ['support_ticket_resolved', { resolution: 'Refunded' }],
  ['support_chat_started', { topic: 'Delivery' }],
  ['survey_started', { survey_id: 'q1' }],
  ['survey_completed', { survey_id: 'q1' }],
  ['survey_completed', { survey_id: 'q1', question_count: 5 }],
  ['ad_spend', { ...MONEY, impressions: 12400, clicks: 310 }],
  ...['accept', 'decline', 'cancel'].map((user_action): [string, Record<string, string>] => [
    'mcp_tool_called',
    { tool_name: 'search', user_action },
  ]),
  ...['0s', '0.84s', '5.2s', '75s'].flatMap((duration): [string, Record<string, string | boolean>][] => [
    ['mcp_tool_called', { tool_name: 'search', duration }],
    ['mcp_tool_called', { tool_name: 'search', duration, is_error: true }],
    ['mcp_resource_read', { resource_name: 'refunds', duration }],
    ['mcp_resource_read', { resource_name: 'refunds', duration, is_error: true }],
  ]),
  ['mcp_tool_called', { tool_name: 'search', is_error: true }],
  ['mcp_tool_called', { tool_name: 'search', is_error: true, error_type: 'timeout', client_name: 'Acme Assistant' }],
  ['mcp_resource_read', { resource_name: 'refunds' }],
  ['mcp_resource_read', { resource_name: 'refunds', is_error: true }],
  ['mcp_tools_listed', { tool_count: 1 }],
  ['mcp_prompt_used', { prompt_name: 'report' }],
  ['mcp_user_input_requested', { tool_name: 'search' }],
  ['mcp_user_input_requested'],
  ['add_to_cart'],
  ['purchase', { ...MONEY, page_type: 'Product' }],
]

const unmarkedIn = (card: Parameters<typeof RowCard>[0]['card'], labelled?: boolean) => {
  const { unmount } = render(<RowCard card={card} labelled={labelled} />)
  const left = unmarkedTexts()
  unmount()
  return left
}

it('marks the text of every drawing', () => {
  speakTestLanguage()
  const left = EVENTS.map(([kind, custom, auto]) => [kind, unmarkedIn(propertiesCard(kind, custom, auto))] as const)
  expect(left.filter(([, texts]) => texts.length > 0)).toEqual([
    // What the customer sent, inside a sentence of ours.
    ['chat_message_sent', ['poll']],
    ['chat_message_sent', ['poll']],
    ['chat_message_read', ['poll']],
    ['export_started', ['CSV']],
    ['share', ['article']],
  ])
})

it('marks the labels of where an event came from', () => {
  speakTestLanguage()
  const sent = {
    $channel: 'Email',
    $referrer: 'https://google.com/',
    $utmSource: 'newsletter',
    $utmMedium: 'email',
    $utmCampaign: 'launch',
    $utmTerm: 'analytics',
    $utmContent: 'top',
    $locale: 'en-US',
  }
  expect(unmarkedIn(originCard('signin', sent), true)).toEqual([])
  const context = {
    $bot: 'true',
    $bot_reason: 'ua',
    $bot_score: '3',
    $verified_bot: 'false',
    $pageTitle: 'Home',
    $timezone: 'UTC',
    $screenSize: '1x2',
    $sdkVersion: '1',
    $url: 'Home',
  }
  expect(unmarkedIn(originCard('signin', context), true)).toEqual([])
  const device = { $lib: '1', $networkType: '4', $screenScale: '3', $status_code: '200', $passive: 'true' }
  expect(unmarkedIn(originCard('signin', device), true)).toEqual([])
  expect(unmarkedIn(originCard('signin', { ...APP, $deviceManufacturer: 'NVIDIA' }), true)).toEqual(['112 · NVIDIA'])
})
