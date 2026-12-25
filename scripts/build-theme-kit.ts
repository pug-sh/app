// Builds the theme kit pug-sh/themes vendors: this build's theme checker bundled for Bun, the format's
// JSON Schema, and the commit both came from. Run it from a commit that is deployed, so the repository
// never approves a file members' browsers would warn about:
//   bun run build:theme-kit ../themes/kit
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { linguiMacros } from './lingui-macros'

const [out] = process.argv.slice(2)
if (!out) {
  console.error('usage: bun run build:theme-kit <dir>')
  process.exit(1)
}
const root = path.resolve(import.meta.dirname, '..')
// git's answer, trimmed. A command that fails ends the build, since each answer decides what SOURCE claims.
const git = (...args: string[]) => {
  const result = Bun.spawnSync(['git', ...args], { cwd: root })
  if (result.exitCode !== 0) {
    console.error(`build:theme-kit: git ${args.join(' ')} failed: ${result.stderr.toString().trim()}`)
    process.exit(1)
  }
  return result.stdout.toString().trim()
}
// Untracked files count: the bundler reads the working tree, so one could reach the kit without being in
// the commit SOURCE names.
if (git('status', '--porcelain') !== '') {
  console.error('build:theme-kit: commit or stash your changes first; the kit names the commit it came from')
  process.exit(1)
}
const commit = git('rev-parse', 'HEAD')
const built = await Bun.build({
  entrypoints: [path.join(root, 'src/theme/kit.ts')],
  target: 'bun',
  format: 'esm',
  plugins: [linguiMacros],
})
if (!built.success) {
  for (const log of built.logs) console.error(log)
  process.exit(1)
}
const dir = path.resolve(out)
mkdirSync(dir, { recursive: true })
writeFileSync(path.join(dir, 'theme-kit.js'), await built.outputs[0].text())
copyFileSync(path.join(root, 'schemas/theme/v1.json'), path.join(dir, 'v1.json'))
writeFileSync(path.join(dir, 'SOURCE'), `${commit}\n`)
console.log(`wrote theme-kit.js, v1.json and SOURCE (${commit.slice(0, 7)}) to ${dir}`)
