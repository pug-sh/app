import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { findChips, hover, marker, openNotes, personNote, pointAt, renderChart } from '@/test/note-charts'
import { contentNote } from '@/test/pug-notes'
import { sentence } from '@/test/sentence'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  const { goalsRPC } = await import('@/test/goals-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc), goalsRPCAtom: atom(goalsRPC) }
})

// The vendored charts size themselves off the DOM, which happy-dom reports as 0x0.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

const start = '2026-05-02T00:00:00Z'
const from = (startTime: string, endTime: string) => ({
  startTime: timestampFromDate(new Date(startTime)),
  endTime: timestampFromDate(new Date(endTime)),
})
const show = (fields = {}, ...others: ReturnType<typeof personNote>[]) =>
  renderChart(OrgRole.VIEWER, [contentNote('Harbour Lights', 1200, [], { start, ...fields }), ...others])
// What a page translator is told to leave as it is.
const kept = (part?: Element | null) =>
  [...(part?.querySelectorAll('[translate="no"]') ?? [])].map(({ textContent }) => textContent)

beforeEach(() => {
  vi.resetAllMocks()
  // A date of another year than now's would say which.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-05-20T12:00:00Z') })
})

afterEach(() => void vi.useRealTimers())

describe("a page translator is kept off new content's name", () => {
  it("in its marker's card", async () => {
    await show()
    const [chip] = await findChips()

    pointAt(chip)

    const card = (await screen.findByText(/UTC/)).closest('[data-note-card]')
    expect(card?.textContent).toMatch(/^New content “Harbour Lights”/)
    expect(kept(card)).toEqual(['“Harbour Lights”', 'pug'])
  })

  it('in the box under the pointer', async () => {
    const { container } = await show()
    await findChips()

    hover(container, 2)

    const box = (await screen.findByText(sentence(/^08:30 . pug$/))).closest('[style*="--lines"]')
    expect(box?.textContent).toMatch(/^New content “Harbour Lights”/)
    expect(kept(box)).toEqual(['“Harbour Lights”', 'pug'])
  })

  it('among what is on that day', async () => {
    const { container } = await show(from('2026-05-01T06:00:00Z', '2026-05-02T23:00:00Z'))
    await findChips()

    hover(container, 2)

    const during = (await screen.findByText(/^During:/)).closest('p')
    expect(during?.textContent).toBe('During: New content “Harbour Lights”')
    expect(kept(during)).toEqual(['“Harbour Lights”'])
  })

  it('over a chart that is all within its days', async () => {
    await show(from('2026-04-20T09:00:00Z', '2026-05-20T00:00:00Z'))

    expect(kept(await marker(/^New content “Harbour Lights”: all of this window$/))).toEqual(['“Harbour Lights”'])
  })

  it('in a list of notes', async () => {
    await show({}, personNote('New prices', '2026-05-02T09:00:00Z'))

    const list = await openNotes(/^2 notes/)

    expect(within(list).getByText(/^New content/).textContent).toBe('New content “Harbour Lights”')
    expect(kept(list)).toEqual(['New prices', 'Ada', '“Harbour Lights”', 'pug'])
  })
})

describe('new content, opened', () => {
  it('has what pug counted, and how its goals are', async () => {
    const goals = [{ name: 'Signed up', did: 36 }]
    await renderChart(OrgRole.VIEWER, [contentNote('Harbour Lights', 1200, goals, { start })])

    const note = await openNotes(/^New content/)

    const row = (label: string) => within(note).getByText(label).nextElementSibling?.textContent
    expect(['Visitors', 'Share of app', 'Signed up'].map(row)).toEqual([
      '1,200 on May 2',
      '31% of 3,870 visitors',
      '36 of 1,200 (3%)',
    ])
    expect(within(note).getByText('Goals are counted within a day of first opening it.')).toBeTruthy()
  })

  // Whoever has an app's public key can choose the name.
  it('has a name that is never read as Markdown, and that a page translator is kept off', async () => {
    const name = '[Free](https://x.dev) **now**'
    await renderChart(OrgRole.VIEWER, [contentNote(name, 1200, [], { start })])

    await openNotes(/^New content/)

    const title = screen.getByRole('heading', { name: /^New content/ })
    expect(title.textContent).toBe(`New content “${name}”`)
    expect(title.querySelector('a, strong')).toBeNull()
    expect(kept(title)).toEqual([`“${name}”`])
  })
})
