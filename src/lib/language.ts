import { i18n } from '@lingui/core'
import { compileMessage } from '@lingui/message-utils/compileMessage'

// English has no language file: its words are in the code. A production build leaves the compiler out, and without it
// their counts and values would show as `{count}`.
i18n.setMessagesCompiler(compileMessage)
i18n.loadAndActivate({ locale: 'en', messages: {} })

export { i18n }

const TRADITIONAL_CHINESE = /\bzh-(Hant|TW|HK|MO)\b/

/**
 * Languages without their countries. Traditional Chinese is one of its own, since the app's Chinese is Simplified. A
 * browser set to it lists a bare `zh` as well, which then stands for Traditional too.
 */
export const withoutCountries = (tags: readonly string[]) =>
  tags.map(tag => (TRADITIONAL_CHINESE.test(tag === 'zh' ? tags.join() : tag) ? 'zh-Hant' : tag.split('-')[0]))
