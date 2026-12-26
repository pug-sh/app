import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { formatOsName } from './brand-icons'
import { CRAWLER_CATEGORY_PROPERTY, CRAWLER_VERIFIED_PROPERTY } from './crawlers'
import { displayNames, englishNames } from './intl'
import { i18n } from './language'
import { formatCountryName } from './location'

export const COUNTRY_PROPERTY = '$country'

// The backend's ISO 3166-1 alpha-2 set (geo.countryCodes): the 249 assigned codes plus XK, which
// Cloudflare returns for Kosovo. A $country outside it was sent by a caller and is shown as sent.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- codes
const COUNTRY_CODES = `
  AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ
  BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR
  CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
  GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU
  ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ
  LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ
  MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF
  PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI
  SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR
  TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW
`
  .trim()
  .split(/\s+/)

const KNOWN_COUNTRIES = new Set(COUNTRY_CODES)

// Names people type that aren't the whole CLDR name, in each language on offer.
/* oxlint-disable lingui/no-unlocalized-strings -- matched with what someone types */
const COUNTRY_ALIASES = new Map([
  ['AE', ['UAE', 'Эмираты', 'Объединённые Арабские Эмираты', '阿联酋']],
  ['AU', ['澳洲']],
  ['BA', ['Bosnia', 'Босния', '波黑']],
  ['BM', ['Бермуды']],
  ['BY', ['Белоруссия']],
  [
    'CD',
    [
      'DR Congo',
      'Democratic Republic of the Congo',
      'ДР Конго',
      'ДРК',
      'Демократическая Республика Конго',
      '刚果民主共和国',
    ],
  ],
  ['CF', ['ЦАР', '中非']],
  ['CG', ['Republic of the Congo', 'Республика Конго', '刚果共和国']],
  ['CI', ['Ivory Coast', 'Берег Слоновой Кости', '象牙海岸']],
  ['CN', ['КНР', '中华人民共和国', '中国大陆']],
  ['CV', ['Cabo Verde']],
  ['CZ', ['Czech Republic', 'Чешская Республика', '捷克共和国']],
  ['DO', ['Доминикана', '多米尼加']],
  ['FK', ['Falklands', 'Фолкленды', '马尔维纳斯群岛']],
  ['FO', ['Фареры']],
  [
    'GB',
    [
      'UK',
      'Great Britain',
      'Britain',
      'England',
      'Scotland',
      'Wales',
      'Northern Ireland',
      'Британия',
      'Соединённое Королевство',
      'Англия',
      'Шотландия',
      'Уэльс',
      'Северная Ирландия',
      '大不列颠',
      '英格兰',
      '苏格兰',
      '威尔士',
      '北爱尔兰',
    ],
  ],
  ['HK', ['Hong Kong', 'Гонконг', '香港', '中国香港']],
  ['ID', ['印尼']],
  ['KG', ['Кыргызстан']],
  ['KP', ['Северная Корея', '北韩', '北朝鲜']],
  ['KR', ['Южная Корея', 'Корея', '南韩', '大韩民国']],
  ['KY', ['Каймановы острова']],
  ['MD', ['Молдавия']],
  ['MK', ['Macedonia', 'Македония', '马其顿']],
  ['MM', ['Myanmar', 'Burma', 'Мьянма', 'Бирма']],
  ['MO', ['Macao', 'Macau', 'Макао', '澳门', '中国澳门']],
  ['NL', ['Holland', 'Голландия']],
  ['PS', ['Palestine', 'Палестина', '巴勒斯坦']],
  ['RU', ['РФ', 'Российская Федерация', '俄国', '俄罗斯联邦']],
  ['SA', ['沙特']],
  ['SC', ['Сейшелы']],
  ['SZ', ['Swaziland', 'Свазиленд']],
  ['TL', ['East Timor']],
  ['TM', ['Туркмения']],
  ['TR', ['Turkey']],
  ['TW', ['中国台湾']],
  ['US', ['USA', 'America', 'United States of America', 'США', 'Америка', 'Соединённые Штаты Америки', '美利坚合众国']],
  ['VA', ['Vatican']],
  ['ZA', ['ЮАР', 'Южная Африка']],
])
/* oxlint-enable lingui/no-unlocalized-strings */

// Cloudflare's CF-IPContinent codes.
const CONTINENTS = new Map([
  ['AF', msg`Africa`],
  ['AN', msg`Antarctica`],
  ['AS', msg`Asia`],
  ['EU', msg`Europe`],
  ['NA', msg`North America`],
  ['OC', msg`Oceania`],
  ['SA', msg`South America`],
  ['T1', msg`Tor network`],
])

const CRAWLER_CATEGORIES = new Map([
  ['answers', msg`AI answers`],
  ['search', msg`Search`],
  ['training', msg`AI training`],
  ['seo', msg`SEO tools`],
  ['other', msg`Other`],
])

// What the SDKs send as $platform.
const PLATFORMS = ['web', 'ios', 'android', 'server', 'macos', 'windows', 'linux']

const platformLabel = (value: string) => {
  if (value === 'web') return t`Web`
  if (value === 'server') return t`Server`
  return PLATFORMS.includes(value) ? (formatOsName(value) ?? value) : value
}

// Whether the request came from the operator's published IP ranges.
const CRAWLER_VERDICTS = new Map([
  ['verified', msg`Verified`],
  ['failed', msg`Failed IP check`],
  ['unchecked', msg`Not checked`],
])

// Ingest canonicalizes tags, so any other spelling matches nothing and is shown as sent.
const localeLabel = (value: string, names = displayNames) => {
  try {
    if (Intl.getCanonicalLocales(value)[0] !== value) return value
    return names({ type: 'language', languageDisplay: 'standard', fallback: 'none' }).of(value) ?? value
  } catch {
    return value
  }
}

type ValueDomain = {
  label: (value: string) => string
  // The same in English, which finds a value too.
  english: (value: string) => string | undefined
  // The closed set, if any: the picker lists it and typed text resolves against it.
  values?: readonly string[]
  aliases?: ReadonlyMap<string, readonly string[]>
}

const namedDomain = (names: ReadonlyMap<string, MessageDescriptor>) => ({
  label: (value: string) => {
    const name = names.get(value)
    return name ? i18n._(name) : value
  },
  english: (value: string) => names.get(value)?.message,
  values: [...names.keys()],
})

const DOMAINS = new Map<string, ValueDomain>([
  [
    COUNTRY_PROPERTY,
    {
      label: value => (KNOWN_COUNTRIES.has(value) ? formatCountryName(value) : value),
      english: value => (KNOWN_COUNTRIES.has(value) ? englishNames({ type: 'region' }).of(value) : undefined),
      values: COUNTRY_CODES,
      aliases: COUNTRY_ALIASES,
    },
  ],
  ['$continent', namedDomain(CONTINENTS)],
  ['$platform', { label: platformLabel, english: value => value, values: PLATFORMS }],
  ['$locale', { label: localeLabel, english: value => localeLabel(value, englishNames) }],
  [CRAWLER_CATEGORY_PROPERTY, namedDomain(CRAWLER_CATEGORIES)],
  [CRAWLER_VERIFIED_PROPERTY, namedDomain(CRAWLER_VERDICTS)],
])

const withoutAccents = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '')

const matchKey = (text: string) =>
  withoutAccents(text)
    .toLowerCase()
    .replace(/^\s*the\s+/, '')
    .replaceAll('&', 'and')
    .replace(/[^\p{L}\p{N}]/gu, '')

export const labelsPropertyValues = (property: string) => DOMAINS.has(property)

export const propertyValueLabel = (property: string, value: string) => DOMAINS.get(property)?.label(value) ?? value

// Not "(direct)": ingest books a tagged link that sends no referrer under its UTM's channel, and an event with no
// $url gets no channel at all.
const EMPTY_VALUE_LABELS = new Map([
  ['$referrerDomain', msg`(no referrer)`],
  ['$referrer', msg`(no referrer)`],
])

export const emptyValueLabel = (property: string) => i18n._(EMPTY_VALUE_LABELS.get(property) ?? msg`(not set)`)

export const knownPropertyValues = (property: string) => DOMAINS.get(property)?.values ?? []

/* oxlint-disable lingui/no-unlocalized-strings -- matched with what someone types */
const SPELLED_OUT = [
  [/^St\. /, 'Saint '],
  [/ & /g, ' and '],
  ['о-ва', 'острова'],
  ['о-в', 'остров'],
  ['Св.', 'Святой'],
] as const
/* oxlint-enable lingui/no-unlocalized-strings */

// What a value is found by besides its code. cmdk folds case only, so "turkiye" would miss Türkiye
// and "saint lucia" would miss St. Lucia. Russian shortens islands: "о-ва Кука".
export const propertyValueKeywords = (property: string, value: string) => {
  const domain = DOMAINS.get(property)
  if (!domain) return []
  const label = domain.label(value)
  const names = [label, domain.english(value) ?? label]
  const spelled = names.map(name =>
    SPELLED_OUT.reduce((text, [short, long]) => text.replace(short, long), withoutAccents(name)),
  )
  return [...new Set([...names, ...spelled, ...(domain.aliases?.get(value) ?? [])])]
}

// By language too, since what a value is called depends on it.
const resolvers = new Map<string, Map<string, string>>()

const resolverFor = (property: string, values: readonly string[]) => {
  const cacheKey = `${i18n.locale}:${property}`
  const cached = resolvers.get(cacheKey)
  if (cached) return cached
  const byKey = new Map(values.map(value => [matchKey(value), value]))
  for (const value of values) {
    for (const keyword of propertyValueKeywords(property, value)) {
      const key = matchKey(keyword)
      if (!byKey.has(key)) byKey.set(key, value)
    }
  }
  resolvers.set(cacheKey, byKey)
  return byKey
}

// Typed text to its code by code, name or alias, ignoring case, accents and punctuation. The backend
// matches exactly, so a typed "in" would otherwise filter on nothing.
export const resolvePropertyValue = (property: string, input: string) => {
  const values = DOMAINS.get(property)?.values
  if (!values) return input
  return resolverFor(property, values).get(matchKey(input)) ?? input
}
