export default {
  locales: ['en'],
  sourceLocale: 'en',
  // Ours set up English as they load, and need no provider around them.
  runtimeConfigModule: { i18n: ['@/lib/language', 'i18n'], Trans: ['@/lib/trans', 'Trans'] },
}
