import type { JsonObject } from '@bufbuild/protobuf'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { KINDS } from '@/test/event-kinds'
import { speak } from '@/test/speak'
import { partitionEventProps, resolveInlineProps, standardProperties } from './well-known-events'

// The SDKs send a well-known field under its camelCase JSON name (`screenName`) and ingest stores keys as sent, while
// the schemas name it in snake_case (`screen_name`). Either spelling is the field, shown under the key it came with.

describe('partitionEventProps', () => {
  it('files a field sent under its camelCase name with its schema, under the key it was sent with', () => {
    expect(partitionEventProps('screen_view', { screenName: 'Home', screenClass: 'HomeScreen', tab: 'tv' })).toEqual({
      schemaProps: [
        ['screenName', 'Home'],
        ['screenClass', 'HomeScreen'],
      ],
      extraProps: [['tab', 'tv']],
    })
  })

  it('still files a field sent under its proto name', () => {
    expect(partitionEventProps('screen_view', { screen_name: 'Home' })).toEqual({
      schemaProps: [['screen_name', 'Home']],
      extraProps: [],
    })
  })

  // A customer's own snake_case beside the SDK's camelCase is the one field twice: the camelCase one is it, and the other
  // is left out here (the opened row's JSON still shows it).
  it('takes the camelCase value when both spellings carry a value, and leaves the other out', () => {
    expect(partitionEventProps('screen_view', { screen_name: 'Home', screenName: 'Settings' })).toEqual({
      schemaProps: [['screenName', 'Settings']],
      extraProps: [],
    })
  })

  it('keeps the proto name when the camelCase one came empty', () => {
    expect(partitionEventProps('screen_view', { screen_name: 'Home', screenName: '' })).toEqual({
      schemaProps: [['screen_name', 'Home']],
      extraProps: [],
    })
  })

  it('takes the camelCase value when the proto name came empty', () => {
    expect(partitionEventProps('screen_view', { screen_name: '', screenName: 'Home' })).toEqual({
      schemaProps: [['screenName', 'Home']],
      extraProps: [],
    })
  })

  it('resolves an aliased kind before its fields', () => {
    expect(partitionEventProps('screenView', { screenName: 'Home' })).toEqual({
      schemaProps: [['screenName', 'Home']],
      extraProps: [],
    })
  })

  it("matches only the fields of the event's own kind", () => {
    expect(partitionEventProps('click', { clickCount: '2' })).toEqual({
      schemaProps: [],
      extraProps: [['clickCount', '2']],
    })
  })

  it('leaves an event with no schema as it came', () => {
    expect(partitionEventProps('playback_started', { playerName: 'tv' })).toEqual({
      schemaProps: [],
      extraProps: [['playerName', 'tv']],
    })
  })

  it("files how someone signed up or in with their schemas, apart from the customer's own", () => {
    expect(partitionEventProps('signup', { method: 'google', plan: 'pro' })).toEqual({
      schemaProps: [['method', 'google']],
      extraProps: [['plan', 'pro']],
    })
    expect(partitionEventProps('signin', { method: 'sso' })).toEqual({
      schemaProps: [['method', 'sso']],
      extraProps: [],
    })
  })

  it("files what was shared, how and which item with the share's schema", () => {
    const shared = { contentType: 'article', method: 'whatsapp', itemId: 'post-1', campaign: 'spring' }
    expect(partitionEventProps('share', shared)).toEqual({
      schemaProps: [
        ['contentType', 'article'],
        ['method', 'whatsapp'],
        ['itemId', 'post-1'],
      ],
      extraProps: [['campaign', 'spring']],
    })
  })
})

describe('resolveInlineProps', () => {
  it("writes a scroll's depth as its card does", () => {
    expect(resolveInlineProps('scroll', { percent: 75 }).headline).toBe('75%')
    speak('ru')
    expect(resolveInlineProps('scroll', { percent: 75 }).headline).toBe('75\u00a0%')
  })

  it("leads a screen share's or a recording's cell with its call", () => {
    const ids = { conversationId: 'conv-1', callId: 'call-1' }
    expect(resolveInlineProps('chat_call_screen_shared', ids).headline).toBe('call-1')
    expect(resolveInlineProps('chat_call_recording_started', ids).headline).toBe('call-1')
  })

  it('headlines an event whose fields arrive in camelCase', () => {
    expect(resolveInlineProps('app_update', { previousVersion: '3.0.2', appVersion: '3.1.0' })).toEqual({
      headline: '3.0.2 → 3.1.0',
      headlinePairs: [
        ['previousVersion', '3.0.2'],
        ['appVersion', '3.1.0'],
      ],
      props: [],
    })
  })

  it('headlines a field sent both ways by its camelCase value, and lists neither spelling again', () => {
    expect(
      resolveInlineProps('app_update', {
        previous_version: '2.9.0',
        previousVersion: '3.0.2',
        app_version: '3.0.0',
        appVersion: '3.1.0',
      }),
    ).toEqual({
      headline: '3.0.2 → 3.1.0',
      headlinePairs: [
        ['previousVersion', '3.0.2'],
        ['appVersion', '3.1.0'],
      ],
      props: [],
    })
  })

  it("lists the rest of the fields under their sent keys, ahead of the customer's own", () => {
    expect(
      resolveInlineProps('app_crashed', {
        errorMessage: 'cart was null',
        errorType: 'NullPointerException',
        build: 'beta',
      }),
    ).toEqual({
      headline: 'cart was null',
      headlinePairs: [['errorMessage', 'cart was null']],
      props: [
        ['errorType', 'NullPointerException'],
        ['build', 'beta'],
      ],
    })
  })

  it('headlines how someone signed up or in', () => {
    expect(resolveInlineProps('signup', { method: 'google' }).headline).toBe('google')
    expect(resolveInlineProps('signin', { method: 'sso' }).headline).toBe('sso')
  })

  it('headlines what was shared and how', () => {
    expect(resolveInlineProps('share', { contentType: 'article', method: 'whatsapp' }).headline).toBe(
      'article via whatsapp',
    )
    expect(resolveInlineProps('share', { content_type: 'image' }).headline).toBe('image')
    expect(resolveInlineProps('share', { method: 'copy_link' }).headline).toBe('via copy_link')
  })

  it("headlines an assistant's call by its tool, then by what went wrong or what the person did", () => {
    const headline = (kind: string, sent: JsonObject) => resolveInlineProps(kind, sent).headline
    expect(headline('mcp_tool_called', { toolName: 'search_orders', isError: false })).toBe('search_orders')
    expect(headline('mcp_tool_called', { tool_name: 'search_orders', error_type: 'timeout' })).toBe(
      'search_orders · timeout',
    )
    expect(headline('mcp_tool_called', { tool_name: 'cancel_order', user_action: 'decline' })).toBe(
      'cancel_order · decline',
    )
    expect(headline('mcp_resource_read', { resource_name: 'refunds', error_type: 'not_found' })).toBe(
      'refunds · not_found',
    )
    expect(headline('mcp_prompt_used', { prompt_name: 'weekly_report' })).toBe('weekly_report')
    expect(headline('mcp_user_input_requested', { tool_name: 'cancel_order' })).toBe('cancel_order')
  })

  // A plan reads by its name, as the billing card names it, and by its id only when the event sends no name. A plan sent
  // both ways shows once: both fields are the headline's, so the id never follows it as a property of its own.
  it.each([
    'subscription_started',
    'subscription_renewed',
    'subscription_canceled',
    'subscription_paused',
    'subscription_resumed',
    'subscription_trial_will_end',
    'trial_started',
    'trial_converted',
    'invoice_paid',
    'invoice_failed',
    'payment_succeeded',
    'payment_failed',
  ])('headlines %s by its plan name, then its plan id', kind => {
    expect(resolveInlineProps(kind, { planName: 'Pro', planId: 'price_1Nx' })).toEqual({
      headline: 'Pro',
      headlinePairs: [
        ['planName', 'Pro'],
        ['planId', 'price_1Nx'],
      ],
      props: [],
    })
    expect(resolveInlineProps(kind, { plan_id: 'price_1Nx' }).headline).toBe('price_1Nx')
  })

  it('puts the plan name ahead of what else a headline says, and leaves the id out', () => {
    const canceled = { planName: 'Pro', planId: 'price_1Nx', reason: 'too_expensive' }
    expect(resolveInlineProps('subscription_canceled', canceled).headline).toMatch(/^Pro \S+ too_expensive$/)
    const started = { planName: 'Pro', planId: 'price_1Nx', amount: 20, currency: 'USD' }
    expect(resolveInlineProps('subscription_started', started).headline).toMatch(/^Pro \S+ \$20\.00$/)
  })

  it('headlines a converted trial by its plan beside what it paid, as a subscription start', () => {
    const converted = { planName: 'Pro', planId: 'price_1Nx', amount: 20, currency: 'USD', trialId: 'trial_1Nx' }
    const result = resolveInlineProps('trial_converted', converted)
    expect(result.headline).toMatch(/^Pro \S+ \$20\.00$/)
    expect(result.headlinePairs).toEqual([
      ['planName', 'Pro'],
      ['planId', 'price_1Nx'],
      ['amount', '20'],
    ])
    expect(resolveInlineProps('trial_converted', { amount: 20, currency: 'USD' }).headline).toBe('$20.00')
  })

  it('headlines a plan change by the names of its plans, the way it reads their ids', () => {
    const byIds = resolveInlineProps('subscription_changed', { previousPlanId: 'Basic', newPlanId: 'Pro' }).headline
    const change = { previousPlanName: 'Basic', previousPlanId: 'basic', newPlanName: 'Pro', newPlanId: 'pro' }
    expect(resolveInlineProps('subscription_changed', change)).toEqual({
      headline: byIds,
      headlinePairs: [
        ['previousPlanName', 'Basic'],
        ['previousPlanId', 'basic'],
        ['newPlanName', 'Pro'],
        ['newPlanId', 'pro'],
      ],
      props: [],
    })
    expect(byIds).toMatch(/^Basic \S+ Pro$/)
  })

  // An invoice or a payment names its plan beside its amount, as a subscription's start does.
  it.each(['invoice_paid', 'payment_succeeded'])('headlines %s by its plan name beside its amount', kind => {
    const paid = resolveInlineProps(kind, { planName: 'Pro', amount: 20, currency: 'USD', invoiceId: 'in_1Nx' })
    expect(paid.headline).toMatch(/^Pro \S+ \$20\.00$/)
    expect(paid.headlinePairs).toContainEqual(['planName', 'Pro'])
    expect(paid.props.map(([key]) => key)).not.toContain('planName')
    expect(resolveInlineProps(kind, { amount: 20, currency: 'USD' }).headline).toBe('$20.00')
  })

  it.each(['invoice_failed', 'payment_failed'])('headlines %s by its plan name, its amount and why it failed', kind => {
    const failed = { planName: 'Pro', amount: 20, currency: 'USD', reason: 'card_declined', invoiceId: 'in_1Nx' }
    const result = resolveInlineProps(kind, failed)
    expect(result.headline).toMatch(/^Pro \S+ \$20\.00 \S+ card_declined$/)
    expect(result.headlinePairs).toContainEqual(['planName', 'Pro'])
    expect(result.props.map(([key]) => key)).not.toContain('planName')
    expect(resolveInlineProps(kind, { reason: 'card_declined' }).headline).toBe('card_declined')
  })

  // A row's headline sits beside the event's card, which draws its money in the currency's own sign.
  it('writes an amount in its currency, as the card beside it does', () => {
    expect(resolveInlineProps('purchase', { amount: 49.99, currency: 'USD' }).headline).toBe('$49.99')
    expect(resolveInlineProps('cart_viewed', { amount: 1250, currency: 'EUR' }).headline).toBe('€1,250.00')
  })

  it.each(['add_to_cart', 'remove_from_cart'])('writes the price of %s in its currency, after the product', kind => {
    expect(resolveInlineProps(kind, { productId: 'prod-1', price: 24, currency: 'USD' }).headline).toBe(
      'prod-1 · $24.00',
    )
  })

  it('headlines what a campaign cost by the campaign, and an ad by its format beside what it earned', () => {
    const spent = { campaign: 'spring', amount: 20, currency: 'USD', source: 'google', medium: 'cpc' }
    expect(resolveInlineProps('ad_spend', spent)).toMatchObject({
      headline: 'spring · $20.00',
      props: [
        ['source', 'google'],
        ['medium', 'cpc'],
      ],
    })
    const shown = { format: 'rewarded', amount: 0.0042, currency: 'USD' }
    expect(resolveInlineProps('ad_impression', shown).headline).toBe('rewarded · $0.0042')
  })

  it('reads a number sent under the camelCase name', () => {
    expect(resolveInlineProps('rage_click', { element: 'Buy', clickCount: 4 }).headline).toBe('Buy ×4')
  })
})

describe('what a standard event will bring', () => {
  const listed = (kind: string) =>
    standardProperties(kind).map(({ name, valueType }) => `${name} ${PropertyValueType[valueType]}`)

  it('is its fields, as the SDKs name them and the server keeps them', () => {
    expect(listed('chat_attachment_uploaded')).toContain('sizeBytes INTEGER')
    expect(listed('add_to_cart')).toContain('quantity INTEGER')
    expect(listed('add_to_cart')).toContain('price FLOAT')
    expect(listed('mcp_tool_called')).toContain('isError BOOLEAN')
    // A duration is kept as a number of seconds.
    expect(listed('mcp_tool_called')).toContain('duration FLOAT')
  })

  it.each(KINDS)('is known for %s', (kind, message) => {
    const properties = standardProperties(kind)
    expect(properties.map(({ name }) => name)).toEqual(message.fields.map(({ jsonName }) => jsonName))
    expect(properties.filter(({ valueType }) => valueType === PropertyValueType.OTHER)).toEqual([])
  })

  it.each(['loyalty_card_opened', 'constructor'])("isn't known for %s", kind => {
    expect(standardProperties(kind)).toEqual([])
  })
})

describe('the table', () => {
  afterEach(() => vi.restoreAllMocks())

  it('names only fields its schemas have as headlines', async () => {
    // The check runs at import, in development builds and under Vitest, so import a fresh copy with console.error watched.
    vi.resetModules()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await import('./well-known-events')
    expect(error).not.toHaveBeenCalled()
  })
})
