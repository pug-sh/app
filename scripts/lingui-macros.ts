import type { BunPlugin } from 'bun'

/**
 * Turns the marks on a text (`t`, `msg`) into code for what Bun runs or bundles from src, as vite.config.ts has Vite do.
 * Without it Bun loads Lingui's own macro files, which need a Babel package we don't install.
 */
export const linguiMacros: BunPlugin = {
  name: 'lingui-macros',
  setup(build) {
    build.onLoad({ filter: /\/src\/.*\.tsx?$/ }, async ({ path }) => {
      const loader = path.endsWith('x') ? 'tsx' : 'ts'
      const contents = await Bun.file(path).text()
      if (!/from '@lingui\/(core|react)\/macro'/.test(contents)) return { contents, loader }
      const [{ transform }, { default: config }] = await Promise.all([
        import('@lingui/native-tools'),
        import('../lingui.config'),
      ])
      const { code } = await transform(contents, path, {
        macro: { descriptorFields: 'message', runtimeModules: config.runtimeConfigModule },
        sourceMaps: false,
      })
      return { contents: code, loader }
    })
  },
}
