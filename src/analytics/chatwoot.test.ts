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

it.each([
  ['es', 'es'],
  ['pt', 'pt_BR'],
  ['ru', 'ru'],
  ['zh', 'zh_CN'],
])('opens the chat in the language of the app, %s, under its own name for it', async (language, locale) => {
  expect(await openIn(language)).toMatchObject({ locale })
})

it('leaves the chat in the language of our own account in English', async () => {
  expect(await openIn('en')).not.toHaveProperty('locale')
})
