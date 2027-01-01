import type { Messages } from '@lingui/core'
import type { Locale } from 'react-day-picker'
import { trackEvent } from '@/analytics/pug'
import { reportError } from '@/analytics/sentry'
import { capitalized, formatLocal } from './intl'
import { i18n, withoutCountries } from './language'

/** The languages on offer, each in its own words, for someone who can't read the one the page is in. */
/* oxlint-disable lingui/no-unlocalized-strings -- a language's own name */
export const LANGUAGES = {
  en: 'English',
  es: 'Español',
  pt: 'Português (Brasil)',
  ru: 'Русский',
  zh: '简体中文',
}
/* oxlint-enable lingui/no-unlocalized-strings */
export type Language = keyof typeof LANGUAGES

export const LANGUAGE_FLAGS: Record<Language, string> = { en: 'GB', es: 'ES', pt: 'BR', ru: 'RU', zh: 'CN' }

/** The app's text in a language, and what the libraries it draws with say in it. */
export type LanguagePack = {
  messages: Messages
  calendar: Locale
  /** Gives zod its words. Only once the language is in use, or a late file would change them on an English page. */
  forms: () => void
  emoji: () => Promise<[typeof import('emojibase-data/en/data.json'), typeof import('emojibase-data/en/messages.json')]>
}

// English needs none: its texts are in the code, and libraries speak it by themselves.
const PACKS = {
  es: () => import('@/locales/es'),
  pt: () => import('@/locales/pt'),
  ru: () => import('@/locales/ru'),
  zh: () => import('@/locales/zh'),
} satisfies Record<Exclude<Language, 'en'>, unknown>

// index.html works out the language the same way, to name the page's.
const STORED = 'pug:language'

const wanted = () => {
  let stored: unknown
  try {
    stored = JSON.parse(localStorage.getItem(STORED) ?? 'null')
  } catch {}
  const offered = Object.keys(LANGUAGES) as Language[]
  const browser = withoutCountries(navigator.languages)
  return [stored, ...browser].map(id => offered.find(language => language === id)).find(Boolean) ?? 'en'
}

let current: LanguagePack | undefined
/** The pack of the language the app is in. Undefined in English. */
export const languagePack = () => current

const CALENDAR_FORMATTERS = {
  formatCaption: (month: Date) => capitalized(formatLocal(month, { month: 'long', year: 'numeric' })),
}

/** What a calendar takes to be in the app's language. Its weeks start on Monday in all of them, as the charts' do. */
export const calendarWords = () => ({
  locale: current?.calendar,
  formatters: CALENDAR_FORMATTERS,
  weekStartsOn: 1 as const,
})

// As long as index.html gives a file that stalls.
const WAIT_MS = 10_000

/** Loads the language chosen here, or else the browser's own. Where its file doesn't load, the app stays in English. */
export const loadLanguage = async () => {
  const language = wanted()
  if (language === 'en') return
  try {
    const { pack } = await Promise.race([
      PACKS[language](),
      new Promise<never>((_, reject) =>
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
        setTimeout(() => reject(new Error('The language file took too long')), WAIT_MS),
      ),
    ])
    i18n.loadAndActivate({ locale: language, messages: pack.messages })
    pack.forms()
    current = pack
  } catch (error) {
    console.error('Failed to load the language', error)
    // Not while the page is about to reload for its stylesheet: the next load asks for this file again.
    void Promise.resolve(window.stylesheetReady).then(() => {
      reportError(error, { language })
      // Asks past the browser for a file it was given index.html for, or choosing the language again would find that.
      return window.reloadWhenFilesArrive?.(async () => false)
    })
  }
}

/** Keeps the choice and reloads, or half the page could stay in the old language. False when the browser refuses it. */
export const chooseLanguage = (language: Language) => {
  try {
    localStorage.setItem(STORED, JSON.stringify(language))
  } catch {
    return false
  }
  trackEvent('language_set', { language })
  window.location.reload()
  return true
}
