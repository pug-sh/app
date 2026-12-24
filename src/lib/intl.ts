import { i18n } from './language'

// Kept, since building a formatter takes about 45µs and every list row uses a few. One holds on to the language and the
// zone it was built in, so a new language or a new offset from UTC builds another.
const kept = <Options, Format>(build: (locale: string, options: Options) => Format) => {
  const formats = new Map<string, Format>()
  return (options: Options) => {
    const key = JSON.stringify([i18n.locale, new Date().getTimezoneOffset(), options])
    const found = formats.get(key)
    if (found) return found
    const made = build(i18n.locale, options)
    formats.set(key, made)
    return made
  }
}

export const dateFormat = kept(
  (locale, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options),
)

export const displayNames = kept((locale, options: Intl.DisplayNamesOptions) => new Intl.DisplayNames(locale, options))
