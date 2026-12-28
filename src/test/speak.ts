import type { Messages } from '@lingui/core'
import { onTestFinished, vi } from 'vitest'
import { i18n } from '@/lib/language'
import type { Language } from '@/lib/languages'

const FILES = import.meta.glob<{ messages: Messages }>('/src/locales/*.po', { eager: true })

const load = (locale: Language) =>
  i18n.loadAndActivate({ locale, messages: FILES[`/src/locales/${locale}.po`]?.messages ?? {} })

/** Until the test ends, the app's own texts, dates and numbers are in this language. */
export const speak = (language: Language) => {
  load(language)
  onTestFinished(() => load('en'))
}

/** The same for modules imported after this, with the calendar's words too, which only a page load brings. */
export const openIn = async (language: Language) => {
  speak(language)
  localStorage.setItem('pug:language', JSON.stringify(language))
  vi.resetModules()
  const { loadLanguage } = await import('@/lib/languages')
  await loadLanguage()
}
