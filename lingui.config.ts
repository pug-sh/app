import { formatter } from '@lingui/format-po'
import { createSwcExtractor } from '@lingui/native-tools'

export default {
  // English has no file here: its words are in the code.
  locales: ['es', 'pt', 'ru', 'zh'],
  sourceLocale: 'en',
  catalogs: [
    { path: '<rootDir>/src/locales/{locale}', include: ['src'], exclude: ['**/*.test.*', 'src/test/**', 'src/api/**'] },
  ],
  // With line numbers, every edit above a text would change the language files. Moving one to another file still does.
  format: formatter({ lineNumbers: false }),
  extractors: [createSwcExtractor()],
  // Ours set up English as they load, and need no provider around them.
  runtimeConfigModule: { i18n: ['@/lib/language', 'i18n'], Trans: ['@/lib/trans', 'Trans'] },
}
