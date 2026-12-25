// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const LINGUI = 'lingui(no-unlocalized-strings)'
const PUG = 'pug(no-bare-text)'
const FORMAT = 'pug(format-in-one-place)'

const jsx = (code: string) => `export const Part = ({ n, name, open }) => ${code}`

const CASES: [code: string, ...reported: string[]][] = [
  [jsx('<p>Save note</p>'), LINGUI],
  [jsx('<p><Trans>Save note</Trans></p>')],
  [jsx('<p>Sign-in</p>'), LINGUI],
  [jsx('<Tile title="Usage" />'), LINGUI],
  [jsx('<Tile title={t`Usage`} />')],
  ["export const TABS = [{ id: 'usage', label: 'Usage' }]", LINGUI],
  ["export const TABS = [{ id: 'usage', label: msg`Usage` }]"],
  [jsx("toast.error('Couldn’t save the note.')"), LINGUI],
  [jsx("console.error('Couldn’t save the note.')")],

  [jsx('<p>{n} events</p>'), PUG],
  [jsx("<p>{n === 1 ? 'event' : 'events'}</p>"), PUG, PUG],
  [jsx("<p>{name || 'anonymous'}</p>"), PUG],
  [jsx('<p><Plural value={n} one="# event" other="# events" /></p>')],
  [jsx('<Badge>OK</Badge>'), PUG],
  [jsx('<button title="Remove filter" />'), PUG],
  [jsx("<button title={open ? 'Hide details' : 'Show details'} />"), PUG, PUG],
  [jsx('<svg aria-label="Pie chart" />'), PUG],
  [jsx('`${n} events`'), PUG],
  [jsx("t({ message: `of ${n}`, context: 'a count' })")],
  [jsx('console.warn(`try ${n}`)')],
  [jsx('`/p/${n}/events`')],
  [jsx("`${n} ${n === 1 ? 'tile' : 'tiles'}`"), PUG, PUG],
  [jsx('<OptionChip label="granularity" />'), PUG],
  [jsx('<Select><SelectItem value="a">Can edit</SelectItem></Select>'), PUG],
  [jsx("t({ message: open ? 'Hide the note' : 'Show the note' })"), PUG],
  [jsx("<p className={`truncate ${open ? 'text-foreground' : 'font-mono text-faint'}`}>{n}</p>")],
  [jsx("open ? 'bg-primary/10 ring-1' : 'hover:bg-muted/50 md:px-2'")],
  [jsx("open ? 'oklch(0.235 0.018 235)' : `0 0 0 2px var(--background), 0 0 0 4px ${name}`")],

  [jsx('n.toLocaleString()'), FORMAT],
  [jsx("new Intl.DateTimeFormat('en-US').format(n)"), FORMAT],
  [jsx("dateFormat({ month: 'short' }).format(n)")],
  [jsx("Intl.supportedValuesOf('timeZone')")],

  ['export const TITLE = t`Usage`', 'lingui(t-call-in-function)'],
  [jsx('t`Hi ${name.trim()}`'), 'lingui(no-expression-in-message)'],
  [jsx("t`Delete '${name}'?`"), 'lingui(text-restrictions)'],
  [jsx('<p><Trans>{name}</Trans></p>'), 'lingui(no-single-variables-to-translate)'],
  [jsx('<p><Trans>Hi <Trans>there</Trans></Trans></p>'), 'lingui(no-trans-inside-trans)'],

  [`// oxlint-disable-next-line lingui/no-unlocalized-strings -- a brand\n${jsx('<p>Pug Cloud</p>')}`],
  [`// oxlint-disable-next-line lingui/no-unlocalized-strings -- a brand\n${jsx('<p>{name}</p>')}`, 'unused'],
]

let dir = ''
let reported: string[][] = []

// One run for every case: starting oxlint is what takes time.
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'pug-lint-'))
  CASES.forEach(([code], i) => {
    writeFileSync(path.join(dir, `${i}.tsx`), `${code}\n`)
  })
  const { stdout } = spawnSync('node_modules/.bin/oxlint', ['-c', '.oxlintrc.jsonc', '--format=json', dir], {
    encoding: 'utf8',
  })
  const { diagnostics } = JSON.parse(stdout) as { diagnostics: { code?: string; filename: string; message: string }[] }
  reported = CASES.map((_, i) =>
    diagnostics
      .filter(({ filename }) => path.basename(filename) === `${i}.tsx`)
      .map(({ code, message }) => code ?? (/unused/i.test(message) ? 'unused' : message)),
  )
})
afterAll(() => rmSync(dir, { recursive: true }))

describe('the translation rules', () => {
  it.each(CASES.map(([code, ...expected], i) => [code, expected, i] as const))('%s', (_, expected, i) => {
    expect(reported[i]).toEqual(expected)
  })
})
