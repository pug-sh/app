import { describe, expect, it } from 'vitest'
import { i18n } from '@/lib/language'
import { LANGUAGES, type Language } from '@/lib/languages'
import { KINDS } from '@/test/event-kinds'
import { speak } from '@/test/speak'
import { IN_WORDS } from './in-words'

const kinds = KINDS.map(([name]) => name)
const names = () => Object.values(IN_WORDS).map(name => i18n._(name))

describe("the standard events' names in words", () => {
  it.todo('are there for every kind in the protos')

  it('are of kinds in the protos only', () => {
    expect(Object.keys(IN_WORDS).filter(kind => !kinds.includes(kind))).toEqual([])
  })

  it('are short labels', () => {
    expect(names().filter(name => !/^[A-Z].*[^.]$/.test(name) || name.length > 40)).toEqual([])
  })

  it.each(Object.keys(LANGUAGES) as Language[])('are no two alike and no sentences, in %s', language => {
    speak(language)
    expect(new Set(names()).size).toBe(names().length)
    expect(names().filter(name => /[.。]$/.test(name))).toEqual([])
  })
})
