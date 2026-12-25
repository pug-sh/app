import { afterEach, beforeEach, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('VITE_CHATWOOT_WEBSITE_TOKEN', 'token')
})
afterEach(() => {
  vi.unstubAllEnvs()
  delete window.chatwootSettings
})

const openIn = async (locale: string) => {
  // Its script is Chatwoot's, and stays on their server.
  vi.spyOn(document.head, 'appendChild').mockImplementation(node => node)
  const [{ i18n }, { initChat }] = await Promise.all([import('@/lib/language'), import('./chatwoot')])
  i18n.loadAndActivate({ locale, messages: {} })
  initChat()
  return window.chatwootSettings
}

it('opens the chat in the language of the app', async () => {
  expect(await openIn('ru')).toMatchObject({ locale: 'ru' })
})

it('leaves the chat in the language of our own account in English', async () => {
  expect(await openIn('en')).not.toHaveProperty('locale')
})
