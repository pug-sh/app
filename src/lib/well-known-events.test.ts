import { afterEach, describe, expect, it, vi } from 'vitest'
import { partitionEventProps, resolveInlineProps } from './well-known-events'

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

  it('reads a number sent under the camelCase name', () => {
    expect(resolveInlineProps('rage_click', { element: 'Buy', clickCount: 4 }).headline).toBe('Buy ×4')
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
