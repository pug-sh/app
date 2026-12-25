import { beforeEach, expect, it, vi } from 'vitest'
import { runPaintScript } from '@/test/paint-script'

const { reportError, trackEvent } = vi.hoisted(() => ({ reportError: vi.fn(), trackEvent: vi.fn() }))
vi.mock('@/analytics/sentry', () => ({ reportError }))
vi.mock('@/analytics/pug', () => ({ trackEvent }))

const STORED = 'pug:language'

// As a page load reads it: nothing is kept from the test before.
const load = async () => {
  const [languages, { i18n }] = await Promise.all([import('./languages'), import('./language')])
  await languages.loadLanguage()
  return { ...languages, i18n }
}

beforeEach(() => {
  vi.resetModules()
  vi.doUnmock('@/locales/ru')
  localStorage.clear()
  document.documentElement.lang = 'en'
})

it('opens in the language chosen in this browser', async () => {
  localStorage.setItem(STORED, '"ru"')
  const { i18n, calendarWords } = await load()
  expect(i18n.locale).toBe('ru')
  const { locale, formatters } = calendarWords()
  expect(locale?.code).toBe('ru')
  // The calendar's own caption would start in lower case.
  expect(formatters.formatCaption(new Date(2026, 11, 1))).toBe('Декабрь 2026 г.')
  // The words of a form's own checks, which come from zod.
  const { z } = await import('zod')
  expect(z.string().safeParse(1).error?.issues[0].message).toMatch(/[а-я]/)
})

it.each([null, '"en"', '"xx"', '"__proto__"', 'ru', '{'])('opens in English with %s stored', async stored => {
  if (stored) localStorage.setItem(STORED, stored)
  runPaintScript()
  const { i18n, languagePack } = await load()
  expect([i18n.locale, languagePack(), document.documentElement.lang]).toEqual(['en', undefined, 'en'])
  expect(reportError).not.toHaveBeenCalled()
})

it('opens in English where the language file doesn’t load, and says that the page is', async () => {
  const missing = new TypeError('Failed to fetch dynamically imported module')
  vi.doMock('@/locales/ru', () => {
    throw missing
  })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.setItem(STORED, '"ru"')
  runPaintScript()
  expect(document.documentElement.lang).toBe('ru')

  const { i18n, languagePack } = await load()
  expect([i18n.locale, languagePack(), document.documentElement.lang]).toEqual(['en', undefined, 'en'])
  expect(reportError).toHaveBeenCalledOnce()
  expect(log).toHaveBeenCalledOnce()
})

it('names each language on offer in the page’s head before the app loads', async () => {
  const { LANGUAGES } = await load()
  const named = Object.keys(LANGUAGES).map(id => {
    localStorage.setItem(STORED, JSON.stringify(id))
    document.documentElement.lang = 'en'
    runPaintScript()
    return document.documentElement.lang
  })
  expect(named).toEqual(Object.keys(LANGUAGES))
})

it('keeps a choice and reloads', async () => {
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
  const { chooseLanguage } = await load()
  expect(chooseLanguage('ru')).toBe(true)
  expect(localStorage.getItem(STORED)).toBe('"ru"')
  expect(trackEvent).toHaveBeenCalledExactlyOnceWith('language_set', { language: 'ru' })
  expect(reload).toHaveBeenCalledOnce()
})

it('stays where the browser refuses to keep the choice', async () => {
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  const { chooseLanguage } = await load()
  expect(chooseLanguage('ru')).toBe(false)
  expect(reload).not.toHaveBeenCalled()
  expect(trackEvent).not.toHaveBeenCalled()
})
