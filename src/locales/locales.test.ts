import { readFileSync } from 'node:fs'
import { formatter } from '@lingui/format-po'
import { type CompiledMessage, compileMessageOrThrow } from '@lingui/message-utils/compileMessage'
import { describe, expect, it } from 'vitest'
import { LANGUAGES, type Language } from '@/lib/languages'
import lingui from '../../lingui.config'

// What `bun run text:check` can't see: a translation that is there, and broken.

// Texts a language writes as English does.
const SAME: Partial<Record<Language, string[]>> = {
  es: [
    ...['App', 'Asia', 'Audio', 'Auto', 'Detractor', 'Error', 'Esc', 'General', 'Host', 'ID', 'Ideas', 'KPI', 'No'],
    ...['Plan', 'Ranking', 'Script', 'Total', 'TV', 'Video', 'Web', 'bytes', 'min', 'ms', 'ranking', 'total'],
    ...['Auto ({autoText})', 'Emoji: {value}', 'Top {limit}', 'Top {rankedCount}', 'build {build}'],
    ...['{days}d', '{days}d {remHours}h', '{hours}h', '{total}s'],
  ],
  pt: [
    ...['App', 'Auto', 'Checkout', 'Churn', 'Crawler', 'Delete', 'Esc', 'Host', 'ID', 'KPI', 'Link', 'Oceania'],
    ...['Offline', 'Ranking', 'Script', 'Site', 'Total', 'TV', 'Web', 'bytes', 'min', 'ms', 'ranking', 'total'],
    ...['Auto ({autoText})', 'Emoji: {value}', 'Top {limit}', 'Top {rankedCount}', 'build {build}'],
    ...['Via {method}', 'via {method}', 'via {name}', 'via {joinedVia}'],
    ...['{author} via {clientHost}', '{type} via {method}'],
    ...['{days}d', '{days}d {remHours}h', '{hours}h', '{total}s'],
  ],
  ru: ['Acme SSO', 'Delete', 'Esc', 'ID', 'KPI'],
  zh: [
    ...['Acme SSO', 'Delete', 'Esc', 'ID', 'KPI', 'Script', 'Web', '{whole} B'],
    ...['B', 'KB', 'MB', 'GB', 'TB'].map(unit => `{size} ${unit}`),
  ],
}

type Plural = { value: string; type: string; forms: string[]; prints: Set<string> }
type Parts = { values: Set<string>; tags: Set<string>; plurals: Plural[]; words: string }

// The number and values a form prints.
const printedBy = (form: CompiledMessage) =>
  [...form]
    .flatMap(token => (typeof token === 'string' ? (token.match(/#/g) ?? []) : token[0]))
    .sort()
    .join(' ')

const partsOf = (
  message: CompiledMessage,
  parts: Parts = { values: new Set(), tags: new Set(), plurals: [], words: '' },
) => {
  for (const token of message) {
    if (typeof token === 'string') {
      for (const tag of token.match(/<\/?\d+\/?>/g) ?? []) parts.tags.add(tag)
      parts.words += token
      continue
    }
    const [value, type, choices] = token
    parts.values.add(value)
    if (!type || !choices || typeof choices !== 'object') continue
    const { offset: _, ...forms } = choices as Record<string, CompiledMessage>
    // One for a single number, such as `=0`, may leave that number out.
    const inflected = Object.entries(forms).filter(([form]) => type !== 'select' && !/^\d/.test(form))
    const prints = new Set(inflected.map(([, form]) => printedBy(form)))
    parts.plurals.push({ value, type, forms: Object.keys(forms), prints })
    for (const form of Object.values(forms)) partsOf(form, parts)
  }
  return parts
}

const formsOf = (language: Language, type: string) =>
  new Intl.PluralRules(language, { type: type === 'selectordinal' ? 'ordinal' : 'cardinal' }).resolvedOptions()
    .pluralCategories

const list = (parts: Set<string>) => [...parts].sort().join(' ')

const textsOf = async (language: Language) => {
  const file = readFileSync(`src/locales/${language}.po`, 'utf8')
  const texts = await formatter().parse(file, { locale: language, sourceLocale: 'en', filename: `${language}.po` })
  return Object.values(texts).map(({ message = '', translation = '' }) => ({
    english: message,
    translation,
    has: partsOf(compileMessageOrThrow(message)),
    keeps: partsOf(compileMessageOrThrow(translation)),
  }))
}

const translated = Object.keys(LANGUAGES).filter((language): language is Language => language !== 'en')

it('cover each language that text:extract and text:check keep up to date', () => {
  expect(translated).toEqual(lingui.locales)
})

describe.each(translated)('the texts in %s', async language => {
  const texts = await textsOf(language)
  const wrong = (isWrong: (text: (typeof texts)[number]) => boolean) =>
    texts.filter(isWrong).map(({ english, translation }) => `${english} => ${translation}`)

  it('are all read', () => {
    expect(texts.length).toBeGreaterThan(2000)
  })

  it('keep every value and tag', () => {
    expect(wrong(({ has, keeps }) => list(has.values) !== list(keeps.values))).toEqual([])
    expect(wrong(({ has, keeps }) => list(has.tags) !== list(keeps.tags))).toEqual([])
  })

  // The language needs each of its own forms where English has a singular, and where it writes any of them itself. One
  // for a single number stays: `=0` is '0'.
  it('have every plural form', () => {
    const lacks = ({ has, keeps }: (typeof texts)[number]) =>
      has.plurals.some(({ value, type, forms }) => {
        const own: string[] = type === 'select' ? [] : formsOf(language, type)
        const single = forms.filter(form => type === 'select' || /^\d/.test(form))
        const kept = keeps.plurals.filter(plural => plural.value === value && plural.type === type)
        const isShort = (plural: Plural) => {
          const inflects = [...forms, ...plural.forms].some(form => form !== 'other' && own.includes(form))
          return [...single, ...(inflects ? own : [])].some(form => !plural.forms.includes(form))
        }
        return kept.length === 0 || kept.some(isShort)
      })
    expect(wrong(lacks)).toEqual([])
  })

  it('print the same number and values in each form of a plural', () => {
    expect(wrong(({ keeps }) => keeps.plurals.some(({ prints }) => prints.size > 1))).toEqual([])
  })

  it('are not the English pasted in', () => {
    const same = SAME[language] ?? []
    const pasted = ({ english, translation, has }: (typeof texts)[number]) =>
      english === translation && /\p{L}/u.test(has.words) && !same.includes(english)
    expect(wrong(pasted)).toEqual([])
  })
})

// «Задерживать» can mean to stop, but of events it reads as to delay.
it('say in Russian that ad blockers stop events, not that they delay them', async () => {
  const stopped = (await textsOf('ru')).filter(({ english }) => /ad blockers may stop/i.test(english))
  expect(stopped.map(({ translation }) => translation).filter(words => !words.includes('блокировать'))).toEqual([])
})
