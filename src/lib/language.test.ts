import { i18n } from '@lingui/core'
import { expect, it, vi } from 'vitest'

it('fills in English counts in a production build, where Lingui leaves its compiler out', async () => {
  i18n.setMessagesCompiler(undefined as never)
  vi.resetModules()
  await import('./language')

  expect(i18n._('id', { n: 2 }, { message: '{n, plural, one {# event} other {# events}}' })).toBe('2 events')
})
