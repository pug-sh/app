import { readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LANGUAGES, type Language } from '@/lib/languages'
import { speak } from '@/test/speak'
import { speakTestLanguage, wide } from '@/test/test-language'
import {
  COUNTRY_PROPERTY,
  emptyValueLabel,
  knownPropertyValues,
  propertyValueKeywords,
  propertyValueLabel,
  resolvePropertyValue,
} from './property-values'
import { twemojiFlagSrc } from './twemoji'

describe('propertyValueLabel', () => {
  it('names a country code', () => {
    expect(propertyValueLabel('$country', 'IN')).toBe('India')
    expect(propertyValueLabel('$country', 'US')).toBe('United States')
  })

  it('shows a $country outside the ISO set as it was sent', () => {
    // Intl names ZZ "Unknown Region", and a lowercase "in" is not what a filter on India (IN) matches.
    expect(propertyValueLabel('$country', 'ZZ')).toBe('ZZ')
    expect(propertyValueLabel('$country', 'in')).toBe('in')
  })

  it('names platforms, and shows one it does not know as sent', () => {
    expect(propertyValueLabel('$platform', 'ios')).toBe('iOS')
    expect(propertyValueLabel('$platform', 'web')).toBe('Web')
    expect(propertyValueLabel('$platform', 'macos')).toBe('macOS')
    expect(propertyValueLabel('$platform', 'tvos')).toBe('tvos')
  })

  it('names continents and locales', () => {
    expect(propertyValueLabel('$continent', 'EU')).toBe('Europe')
    expect(propertyValueLabel('$continent', 'T1')).toBe('Tor network')
    expect(propertyValueLabel('$locale', 'en-US')).toBe('English (United States)')
    expect(propertyValueLabel('$locale', 'not a tag')).toBe('not a tag')
  })

  // Ingest stores tags canonical, so "en-us" matches nothing; Intl would name it anyway, and "und" as "root".
  it('shows a $locale that is not a canonical, nameable tag as it was sent', () => {
    expect(propertyValueLabel('$locale', 'en-us')).toBe('en-us')
    expect(propertyValueLabel('$locale', 'und')).toBe('und')
    expect(propertyValueLabel('$locale', 'Purchase')).toBe('Purchase')
  })

  it('leaves other properties alone', () => {
    expect(propertyValueLabel('$browser', 'Chrome')).toBe('Chrome')
    expect(propertyValueLabel('country', 'IN')).toBe('IN')
  })

  it('names crawler categories and IP-check verdicts', () => {
    expect(propertyValueLabel('$crawler_category', 'answers')).toBe('AI answers')
    expect(propertyValueLabel('$crawler_category', 'seo')).toBe('SEO tools')
    expect(propertyValueLabel('$crawler_verified', 'failed')).toBe('Failed IP check')
    expect(propertyValueLabel('$crawler_category', 'ads')).toBe('ads')
  })
})

describe('emptyValueLabel', () => {
  it('calls a blank referrer no referrer, and anything else not set', () => {
    expect(emptyValueLabel('$referrerDomain')).toBe('(no referrer)')
    expect(emptyValueLabel('$referrer')).toBe('(no referrer)')
    expect(emptyValueLabel('$utmSource')).toBe('(not set)')
    expect(emptyValueLabel('$country')).toBe('(not set)')
    expect(emptyValueLabel('')).toBe('(not set)')
  })
})

describe('resolvePropertyValue', () => {
  it.each([
    ['india', 'IN'],
    [' INDIA ', 'IN'],
    ['in', 'IN'],
    ['United States', 'US'],
    ['usa', 'US'],
    ['uk', 'GB'],
    ['Turkey', 'TR'],
    ['curacao', 'CW'],
    ["cote d'ivoire", 'CI'],
    ['Saint Kitts and Nevis', 'KN'],
    ['hong kong', 'HK'],
    ['macao', 'MO'],
    ['myanmar', 'MM'],
    ['burma', 'MM'],
    ['palestine', 'PS'],
    ['bosnia', 'BA'],
    ['united states of america', 'US'],
    ['the netherlands', 'NL'],
  ])('resolves %j to %s', (input, code) => {
    expect(resolvePropertyValue('$country', input)).toBe(code)
  })

  it('keeps text it cannot place as typed', () => {
    expect(resolvePropertyValue('$country', 'Atlantis')).toBe('Atlantis')
    expect(resolvePropertyValue('$country', 'Ind')).toBe('Ind')
  })

  it('resolves continents and leaves open sets alone', () => {
    expect(resolvePropertyValue('$continent', 'north america')).toBe('NA')
    expect(resolvePropertyValue('$locale', 'english')).toBe('english')
    expect(resolvePropertyValue('$browser', 'chrome')).toBe('chrome')
  })

  // The backend matches the stored code exactly, so a filter typed as its label has to land on it.
  it('resolves a typed crawler label to its code', () => {
    expect(resolvePropertyValue('$crawler_category', 'ai training')).toBe('training')
    expect(resolvePropertyValue('$crawler_verified', 'Not checked')).toBe('unchecked')
  })

  it.each(Object.keys(LANGUAGES) as Language[])(
    'resolves every name and alias back to its own code in %s',
    language => {
      speak(language)
      const strays = [COUNTRY_PROPERTY, '$continent', '$crawler_category', '$crawler_verified'].flatMap(property =>
        knownPropertyValues(property).flatMap(value =>
          propertyValueKeywords(property, value).filter(keyword => resolvePropertyValue(property, keyword) !== value),
        ),
      )
      expect(strays).toEqual([])
    },
  )
})

it('names values in the language of the app, and takes those names typed', () => {
  expect(resolvePropertyValue('$continent', 'Europe')).toBe('EU')
  speakTestLanguage()
  expect(propertyValueLabel('$continent', 'EU')).toBe(wide('Europe'))
  expect(propertyValueLabel('$locale', 'en-US')).toBe('英語 (アメリカ合衆国)')
  expect(emptyValueLabel('$utmSource')).toBe(`(${wide('not set')})`)
  expect(resolvePropertyValue('$continent', wide('Europe'))).toBe('EU')
  expect(resolvePropertyValue('$country', '日本')).toBe('JP')
  // People type the English names too, whatever language the app is in.
  expect(resolvePropertyValue('$continent', 'Europe')).toBe('EU')
  expect(resolvePropertyValue('$country', 'japan')).toBe('JP')
  expect(propertyValueKeywords('$locale', 'de')).toContain('German')
})

it.each([
  ['США', 'US'],
  ['соединенные штаты', 'US'],
  ['Южная корея', 'KR'],
  ['белоруссия', 'BY'],
  // The browser shortens these: о-ва Кука, о-в Св. Елены, Мьянма (Бирма).
  ['острова Кука', 'CK'],
  ['остров Святой Елены', 'SH'],
  ['Мьянма', 'MM'],
  ['Российская Федерация', 'RU'],
  ['usa', 'US'],
])('finds a country typed as %s in Russian', (typed, code) => {
  speak('ru')
  expect(resolvePropertyValue('$country', typed)).toBe(code)
})

it.each([
  ['EUA', 'US'],
  ['estados unidos', 'US'],
  ['Emirados', 'AE'],
  ['Inglaterra', 'GB'],
  ['Coreia', 'KR'],
  ['holanda', 'NL'],
  ['República Tcheca', 'CZ'],
  ['são tomé e príncipe', 'ST'],
  // As they write them in Portugal.
  ['Vietname', 'VN'],
  ['usa', 'US'],
])('finds a country typed as %s in Portuguese', (typed, code) => {
  speak('pt')
  expect(resolvePropertyValue('$country', typed)).toBe(code)
})

it.each([
  ['EE. UU.', 'US'],
  ['eeuu', 'US'],
  ['estados unidos', 'US'],
  ['Emiratos', 'AE'],
  ['Inglaterra', 'GB'],
  ['Corea', 'KR'],
  ['holanda', 'NL'],
  ['República Checa', 'CZ'],
  ['birmania', 'MM'],
  // As they write them in Latin America.
  ['Arabia Saudita', 'SA'],
  ['Nueva Zelandia', 'NZ'],
  ['usa', 'US'],
])('finds a country typed as %s in Spanish', (typed, code) => {
  speak('es')
  expect(resolvePropertyValue('$country', typed)).toBe(code)
})

it("searches a country's other names in English and the language in use alone", () => {
  expect(propertyValueKeywords('$country', 'US')).not.toContain('EUA')
  speak('pt')
  expect(propertyValueKeywords('$country', 'US')).toEqual(expect.arrayContaining(['USA', 'EUA']))
  expect(propertyValueKeywords('$country', 'US')).not.toContain('США')
})

// The browser calls the first two 中国香港特别行政区 and 阿拉伯联合酋长国.
it.each([
  ['香港', 'HK'],
  ['阿联酋', 'AE'],
  ['刚果金', 'CD'],
  ['usa', 'US'],
])('finds a country typed as %s in Chinese', (typed, code) => {
  speak('zh')
  expect(resolvePropertyValue('$country', typed)).toBe(code)
})

// The picker lists every code with its flag, and public/ never enters the module graph: a code
// without a file is an <img> that 404s behind aria-hidden. 250 is the backend's geo.countryCodes.
it('lists 250 country codes, each with a flag file and a name of its own', () => {
  const codes = knownPropertyValues(COUNTRY_PROPERTY)
  expect(codes).toHaveLength(250)
  const flags = new Set(readdirSync(join(process.cwd(), 'public/twemoji/flags')))
  expect(codes.filter(code => !flags.has(basename(twemojiFlagSrc(code))))).toEqual([])

  const names = codes.map(code => propertyValueLabel(COUNTRY_PROPERTY, code))
  expect(names.filter((name, i) => name === codes[i])).toEqual([])
  expect(new Set(names).size).toBe(codes.length)
})
