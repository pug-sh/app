import type { Messages } from '@lingui/core'
import type { Locale } from 'react-day-picker'
import { trackEvent } from '@/analytics/pug'
import { reportError } from '@/analytics/sentry'
import { capitalized, formatLocal } from './intl'
import { i18n } from './language'

/** The languages on offer, each in its own words, for someone who can't read the one the page is in. */
/* oxlint-disable lingui/no-unlocalized-strings -- a language's own name */
export const LANGUAGES = {
  en: 'English',
  ru: 'Русский (beta)',
}
/* oxlint-enable lingui/no-unlocalized-strings */
export type Language = keyof typeof LANGUAGES

/** The app's text in a language, and what the libraries it draws with say in it. */
export type LanguagePack = {
  messages: Messages
  calendar: Locale
  emoji: () => Promise<[typeof import('emojibase-data/en/data.json'), typeof import('emojibase-data/en/messages.json')]>
}

// English has none: the app's is in the code, and it is what libraries speak by themselves.
const PACKS = {
  ru: () => import('@/locales/ru'),
}

// index.html reads it too, to name the page's language.
const STORED = 'pug:language'

const chosen = () => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORED) ?? 'null')
    return Object.keys(PACKS).find(id => id === stored) as keyof typeof PACKS | undefined
  } catch {
    return undefined
  }
}

let current: LanguagePack | undefined
/** The pack of the language the app is in. Undefined in English. */
export const languagePack = () => current

const CALENDAR_FORMATTERS = {
  formatCaption: (month: Date) => capitalized(formatLocal(month, { month: 'long', year: 'numeric' })),
}

/** What a calendar takes to be in the app's language. */
export const calendarWords = () => ({ locale: current?.calendar, formatters: CALENDAR_FORMATTERS })

/** Loads the language chosen in this browser. Where its file doesn't load, the app stays in English. */
export const loadLanguage = async () => {
  const language = chosen()
  if (!language) return
  try {
    const { pack } = await PACKS[language]()
    i18n.loadAndActivate({ locale: language, messages: pack.messages })
    current = pack
  } catch (error) {
    document.documentElement.lang = i18n.locale
    console.error('Failed to load the language', error)
    reportError(error)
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
