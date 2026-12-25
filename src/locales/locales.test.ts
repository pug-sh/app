import { readFileSync } from 'node:fs'
import { formatter } from '@lingui/format-po'
import { type CompiledMessage, compileMessageOrThrow } from '@lingui/message-utils/compileMessage'
import { describe, expect, it } from 'vitest'
import { LANGUAGES, type Language } from '@/lib/languages'

// What `bun run text:check` can't see: a translation that is there, and broken.

// Texts a language writes as English does.
const SAME: Partial<Record<Language, string[]>> = {
  ru: ['Acme SSO', 'Delete', 'Esc', 'ID', 'KPI'],
}

type Plural = { value: string; type: string; forms: string[] }
type Parts = { values: Set<string>; tags: Set<string>; plurals: Plural[]; words: string }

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
    parts.plurals.push({ value, type, forms: Object.keys(forms) })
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

  // Where English has a singular, the language needs each of its own forms. One for a single number stays: `=0` is '0'.
  it('have every plural form', () => {
    const lacks = ({ has, keeps }: (typeof texts)[number]) =>
      has.plurals.some(({ value, type, forms }) => {
        const needed = [
          ...(forms.includes('one') ? formsOf(language, type) : []),
          ...forms.filter(form => type === 'select' || /^\d/.test(form)),
        ]
        const kept = keeps.plurals.filter(plural => plural.value === value && plural.type === type)
        return kept.length === 0 || kept.some(plural => needed.some(form => !plural.forms.includes(form)))
      })
    expect(wrong(lacks)).toEqual([])
  })

  it('are not the English pasted in', () => {
    const same = SAME[language] ?? []
    const pasted = ({ english, translation, has }: (typeof texts)[number]) =>
      english === translation && /\p{L}/u.test(has.words) && !same.includes(english)
    expect(wrong(pasted)).toEqual([])
  })
})
