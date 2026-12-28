// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { airGapProblems } from './check-air-gap'

describe('airGapProblems', () => {
  const bundle = (text: string) => [
    { path: 'assets/a.js', text },
    { path: 'index.html', text: '<head></head>' },
  ]

  it('passes a bundle that only links out', () => {
    expect(airGapProblems(bundle('`https://docs.pug.sh/sdks`'))).toEqual([])
  })

  it.each(['themes.pug.sh', 'favicons.pug.sh', 'docs.pug.sh/changelog'])('names the file holding %s', host => {
    expect(airGapProblems(bundle(`\`https://${host}\``))).toEqual([`assets/a.js holds ${host}`])
  })

  it.each([
    ['https://pug.sh', ['index.html connects to https://pug.sh']],
    ['https://docs.pug.sh', ['index.html connects to https://docs.pug.sh']],
    ['https://api.internal', []],
    ['https://notpug.sh', []],
  ])('names a preconnect to a host Pug runs: %s', (origin, problems) => {
    const text = `<link rel="preconnect" href="${origin}" crossorigin />`
    expect(airGapProblems([{ path: 'index.html', text }])).toEqual(problems)
  })
})
