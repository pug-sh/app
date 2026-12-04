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

  it('keeps the proto name when both spellings carry a value, and lists the other as Custom', () => {
    expect(partitionEventProps('screen_view', { screen_name: 'Home', screenName: 'Settings' })).toEqual({
      schemaProps: [['screen_name', 'Home']],
      extraProps: [['screenName', 'Settings']],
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
})

describe('resolveInlineProps', () => {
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
