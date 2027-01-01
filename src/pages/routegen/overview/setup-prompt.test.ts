import { expect, it } from 'vitest'
import { PLATFORM_ORDER, PLATFORMS } from './setup-platforms'
import { setupPrompt } from './setup-prompt'

it.each(PLATFORM_ORDER)('sends an agent to pages on %s that it can read', id => {
  const [sdk, names] = setupPrompt(id, 'proj1', 'pub_1').match(/https:\S+/g) ?? []
  expect(sdk).toMatch(/^https:\/\/docs\.pug\.sh\/sdks\/[a-z-]+\/index\.md$/)
  expect(names).toMatch(/^https:\/\/docs\.pug\.sh\/reference\/[a-z-]+\/index\.md$/)
})

it.each(PLATFORM_ORDER)('gives the values that %s starts with', id => {
  const prompt = setupPrompt(id, 'proj1', 'pub_1')
  const isServer = !!PLATFORMS[id].needsPrivateKey
  expect(prompt.includes('proj1')).toBe(!isServer)
  expect(prompt.includes('pub_1')).toBe(!isServer)
  expect(prompt.includes('PUG_API_KEY')).toBe(isServer)
})

it('asks for the script tag where that was picked, whose docs page has the npm package too', () => {
  expect(setupPrompt('script', 'proj1', 'pub_1')).toContain('<head>')
  expect(setupPrompt('web', 'proj1', 'pub_1')).not.toContain('<head>')
})
