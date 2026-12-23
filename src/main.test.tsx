import { act, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const initAnalytics = vi.hoisted(() => vi.fn())
vi.mock('./analytics/pug', () => ({ initAnalytics }))
vi.mock('./analytics/chatwoot', () => ({ initChat: () => {} }))
vi.mock('./lib/translated-text', () => ({ tolerateTranslatedText: () => {} }))
vi.mock('./App.tsx', () => ({ default: () => <p>the app</p> }))

const load = () =>
  act(async () => {
    await import('./main')
  })

describe('main', () => {
  beforeEach(() => {
    vi.resetModules()
    initAnalytics.mockReset()
    document.body.innerHTML = '<div id="root"></div>'
  })
  afterEach(() => {
    delete window.stylesheetReady
    document.body.innerHTML = ''
  })

  // While the stylesheet is missing the page reloads, which would cut short whatever the app had begun.
  it('starts nothing before the stylesheet is here', async () => {
    let arrive = () => {}
    window.stylesheetReady = new Promise(resolve => {
      arrive = resolve
    })
    await load()
    expect(screen.queryByText('the app')).toBeNull()
    expect(initAnalytics).not.toHaveBeenCalled()

    await act(async () => arrive())
    expect(screen.getByText('the app')).toBeTruthy()
    expect(initAnalytics).toHaveBeenCalledOnce()
  })

  it("starts where a Content-Security-Policy refuses index.html's script", async () => {
    await load()
    expect(screen.getByText('the app')).toBeTruthy()
  })
})
