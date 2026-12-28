import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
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
  const { presetName } = await import('./date-presets')
  expect(presetName('Last 7 days')).toBe('Последние 7 дней')
  const { locale, formatters } = calendarWords()
  expect(locale?.code).toBe('ru')
  // The calendar's own caption would start in lower case.
  expect(formatters.formatCaption(new Date(2026, 11, 1))).toBe('Декабрь 2026 г.')
  // The words of a form's own checks, which come from zod.
  const { z } = await import('zod')
  expect(z.string().safeParse(1).error?.issues[0].message).toMatch(/[а-я]/)
})

it.each([
  ['es', 'es', /^Entrada inválida/],
  ['pt', 'pt-BR', /^Entrada inválida/],
  ['zh', 'zh-CN', /[一-鿿]/],
])('brings the calendar and the checks of a form in %s too', async (language, calendar, words) => {
  localStorage.setItem(STORED, JSON.stringify(language))
  const { calendarWords } = await load()
  expect(calendarWords().locale?.code).toBe(calendar)
  const { z } = await import('zod')
  expect(z.string().safeParse(1).error?.issues[0].message).toMatch(words)
})

it('spells Saturday with its accent in the Portuguese calendar', async () => {
  localStorage.setItem(STORED, '"pt"')
  const { calendarWords } = await load()
  const day = calendarWords().locale?.localize.day
  expect([day?.(6, { width: 'short' }), day?.(6, { width: 'wide' })]).toEqual(['sáb', 'sábado'])
})

it.each([null, '"en"', '"xx"', '"__proto__"', 'ru', '{'])('opens in English with %s stored', async stored => {
  if (stored) localStorage.setItem(STORED, stored)
  runPaintScript()
  const { i18n, languagePack } = await load()
  expect([i18n.locale, languagePack(), document.documentElement.lang]).toEqual(['en', undefined, 'en'])
  expect(reportError).not.toHaveBeenCalled()
})

it.each([
  [null, ['ru-RU', 'en'], 'ru'],
  [null, ['de', 'ru', 'en'], 'ru'],
  [null, ['en-GB', 'ru'], 'en'],
  [null, ['de'], 'en'],
  [null, ['es-ES', 'es', 'en'], 'es'],
  [null, ['es-MX', 'en-US'], 'es'],
  [null, ['es-419', 'es', 'en'], 'es'],
  [null, ['pt-BR', 'pt', 'en-US', 'en'], 'pt'],
  [null, ['pt-PT', 'en'], 'pt'],
  [null, ['zh-CN', 'zh', 'en'], 'zh'],
  [null, ['zh-Hans-HK', 'en'], 'zh'],
  // Traditional Chinese, which a browser lists with a bare `zh` after it.
  [null, ['zh-TW', 'zh', 'en'], 'en'],
  [null, ['zh-HK', 'zh', 'en'], 'en'],
  [null, ['zh-MO', 'zh', 'en'], 'en'],
  [null, ['zh-Hant-HK', 'ru'], 'ru'],
  [null, ['zh-TW', 'zh-CN', 'zh', 'en'], 'zh'],
  ['{', ['ru'], 'ru'],
  ['"xx"', ['ru'], 'ru'],
  ['"en"', ['ru'], 'en'],
  ['"ru"', ['en'], 'ru'],
])('with %s stored in a browser set to %s, opens in %s', async (stored, browser, language) => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(browser)
  if (stored) localStorage.setItem(STORED, stored)
  runPaintScript()
  const { i18n } = await load()
  expect([i18n.locale, document.documentElement.lang]).toEqual([language, language])
})

it('opens in English where the language file doesn’t load', async () => {
  vi.doMock('@/locales/ru', () => {
    throw new TypeError('Failed to fetch dynamically imported module')
  })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.setItem(STORED, '"ru"')

  const { i18n, languagePack } = await load()
  expect([i18n.locale, languagePack()]).toEqual(['en', undefined])
  expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { language: 'ru' })
  expect(log).toHaveBeenCalledOnce()
})

it('waits ten seconds for a language file that stalls, and lets one that comes later change nothing', async () => {
  let arrive = () => {}
  vi.doMock('@/locales/ru', async importOriginal => {
    await new Promise<void>(resolve => {
      arrive = resolve
    })
    return importOriginal()
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const [{ loadLanguage, languagePack }, { i18n }, { config, z }] = await Promise.all([
    import('./languages'),
    import('./language'),
    import('zod'),
  ])
  // Every test here shares zod, and an earlier one may have left it in Russian.
  config(z.locales.en())
  localStorage.setItem(STORED, '"ru"')
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())

  const opened = vi.fn()
  void loadLanguage().then(opened)
  await vi.advanceTimersByTimeAsync(9_999)
  expect(opened).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(opened).toHaveBeenCalledOnce()

  vi.useRealTimers()
  arrive()
  await import('@/locales/ru')
  expect([i18n.locale, languagePack()]).toEqual(['en', undefined])
  expect(z.string().safeParse(1).error?.issues[0].message).toMatch(/^Invalid input/)
})

// During a deploy the stylesheet can be missing too, and the page reloads for that until it has both.
it('reports a language file that doesn’t load only once no reload is coming, and asks for it again', async () => {
  vi.doMock('@/locales/ru', () => {
    throw new TypeError('Failed to fetch dynamically imported module')
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let settle = () => {}
  window.stylesheetReady = new Promise(resolve => {
    settle = resolve
  })
  window.reloadWhenFilesArrive = vi.fn(async () => {})
  onTestFinished(() => {
    delete window.stylesheetReady
    delete window.reloadWhenFilesArrive
  })
  localStorage.setItem(STORED, '"ru"')
  await load()
  expect(reportError).not.toHaveBeenCalled()

  settle()
  await vi.waitFor(() => expect(reportError).toHaveBeenCalledOnce())
  // Past the browser, which may have kept a wrong answer for it. The page is in use by then, so it doesn't reload.
  const mayReload = vi.mocked(window.reloadWhenFilesArrive).mock.lastCall?.[0]
  expect(await mayReload?.()).toBe(false)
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
  const refusal = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  // Vitest doesn't undo a spy on happy-dom's storage by itself.
  onTestFinished(() => refusal.mockRestore())
  const { chooseLanguage } = await load()
  expect(chooseLanguage('ru')).toBe(false)
  expect(reload).not.toHaveBeenCalled()
  expect(trackEvent).not.toHaveBeenCalled()
})
