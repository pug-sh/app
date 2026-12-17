// Copies every SVG of a pinned Twemoji release into public/twemoji/, and writes src/lib/twemoji-manifest.txt: the file
// name stem of each emoji the files draw, one a line, sorted.
//   bun run sync:twemoji
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { twemojiPath } from '../src/lib/twemoji'

const TWEMOJI_REPOSITORY = 'https://github.com/jdecked/twemoji.git'
const TWEMOJI_TAG = 'v17.0.3'
// A tag can move; the commit can't, so a sync refuses any other.
const TWEMOJI_COMMIT = 'b6b55fef1e8636b540a6d016a4729ca8cdf2e60b'

// Files copied under a second name. Twemoji keeps U+FE0F in the name of every emoji that holds a zero-width joiner, but
// for eye in speech bubble, whose file drops it. The copy lets twemojiStem find that file by the same rule as the rest.
export const TWEMOJI_ALIASES: Record<string, string> = { '1f441-fe0f-200d-1f5e8-fe0f': '1f441-200d-1f5e8' }

// What a sync does, given the release's file name stems and the .svg paths already under public/twemoji/: each copy as
// [the release's stem, the path it lands at], the files to remove, and the manifest's text.
export const syncPlan = (releaseStems: string[], existing: string[]) => {
  const release = new Set(releaseStems)
  const copies: [stem: string, target: string][] = releaseStems.map(stem => [stem, twemojiPath(stem)])
  for (const [alias, source] of Object.entries(TWEMOJI_ALIASES)) {
    if (!release.has(source)) throw new Error(`Twemoji ${TWEMOJI_TAG} has no ${source}, which ${alias} copies`)
    copies.push([source, twemojiPath(alias)])
  }
  const targets = new Set(copies.map(([, target]) => target))
  const removals = existing.filter(file => !targets.has(file)).sort()
  const stems = [...releaseStems, ...Object.keys(TWEMOJI_ALIASES)].sort()
  return { copies, removals, manifest: stems.map(stem => `${stem}\n`).join('') }
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()

// The tag's commit alone, fetching the blobs of only what is checked out: the SVGs, about 10 MB.
const SHALLOW_CLONE = ['-q', '--depth=1', '--filter=blob:none', '--no-checkout']

if (import.meta.main) {
  const root = path.resolve(import.meta.dirname, '..')
  const target = path.join(root, 'public/twemoji')
  const work = mkdtempSync(path.join(tmpdir(), 'twemoji-'))
  try {
    const clone = path.join(work, 'twemoji')
    git('clone', ...SHALLOW_CLONE, `--branch=${TWEMOJI_TAG}`, TWEMOJI_REPOSITORY, clone)
    git('-C', clone, 'sparse-checkout', 'set', '--no-cone', '/assets/svg/')
    git('-C', clone, 'checkout', '-q')
    const head = git('-C', clone, 'rev-parse', 'HEAD')
    if (head !== TWEMOJI_COMMIT) throw new Error(`Twemoji ${TWEMOJI_TAG} is ${head}, not the pinned ${TWEMOJI_COMMIT}`)

    const svgs = path.join(clone, 'assets/svg')
    const releaseStems = readdirSync(svgs)
      .filter(name => name.endsWith('.svg'))
      .map(name => name.slice(0, -'.svg'.length))
    const existing = readdirSync(target, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.svg'))
    const plan = syncPlan(releaseStems, existing)

    for (const file of plan.removals) rmSync(path.join(target, file))
    for (const [stem, file] of plan.copies) {
      mkdirSync(path.dirname(path.join(target, file)), { recursive: true })
      copyFileSync(path.join(svgs, `${stem}.svg`), path.join(target, file))
    }
    writeFileSync(path.join(root, 'src/lib/twemoji-manifest.txt'), plan.manifest)
    const sha256 = createHash('sha256').update(plan.manifest).digest('hex')
    console.log(`${plan.copies.length} emoji, manifest sha256 ${sha256}`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
