import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Toaster } from 'sonner'
import { beforeEach, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  burstNote,
  chipsDrawn,
  hover,
  lineChart,
  personNote,
  RISING,
  rangeNote,
  renderPage,
  withNotes,
} from '@/test/note-charts'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { NotesControl } from './notes-control'
import { NotesPrint } from './notes-print'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

const NOTES = [
  burstNote('Bots', '2026-05-01T09:00:00Z', { newVisitorCount: 222n }),
  personNote('Launch', '2026-05-02T09:00:00Z', { category: Category.RELEASE, uri: 'https://x.dev/launch' }),
  personNote('Sale\nIn every region', '2026-05-02T10:00:00Z', { clientHost: 'assistant.example' }),
  rangeNote('Outage', '2026-04-20T09:00:00Z', '2026-05-20T09:00:00Z', { category: Category.INCIDENT }),
  rangeNote('Trial', '2026-05-02T12:00:00Z', '2026-05-03T06:00:00Z'),
]
const open = async (notes = NOTES) =>
  renderPage(
    OrgRole.MEMBER,
    notes,
    <>
      <NotesControl />
      {withNotes(lineChart(RISING))}
      <NotesPrint />
      <Toaster />
    </>,
  )
const press = (name: RegExp) => act(async () => fireEvent.click(screen.getAllByRole('button', { name })[0]))
const says = (text: string) => expect(document.body.textContent).toContain(wide(text))

// The notes' own words, a zone's name, how a link starts, and what the toasts' library says.
const KNOWN = /^(Outage:?|Trial, .*|Launch|page_view|(https:\/\/)?(x\.dev.*)?|.* UTC.*|pug|Notifications alt\+T)$/
// Named in src/lib and src/components, which nobody has marked yet.
const OTHERS = /^(Release|Campaign|Incident|Experiment|Traffic|Data|Audience|Other|Emoji: .*)$/
const unmarked = () => unmarkedTexts().filter(text => !KNOWN.test(text) && !OTHERS.test(text))

beforeEach(() => {
  vi.clearAllMocks()
  speakTestLanguage()
})

it('marks the text of notes on a chart, in its hover box and on paper', async () => {
  const { container } = await open()
  await waitFor(() => expect(chipsDrawn()).not.toHaveLength(0))
  says('all of this window')
  expect(unmarked()).toEqual([])
  hover(container, 1)
  await act(async () => {})
  says('During:')
  expect(unmarked()).toEqual([])
})

it('marks the text of the switch for notes', async () => {
  await open()
  await press(new RegExp(wide('On')))
  says('Only for you, across this project.')
  expect(unmarked()).toEqual([])
})

it('marks the text of the drawer that reads and writes notes', async () => {
  await open()
  await waitFor(() => expect(chipsDrawn()).not.toHaveLength(0))
  await press(new RegExp(`^2 ${wide('notes')}`))
  expect(unmarked()).toEqual([])
  await press(/Launch/)
  says('Back to 2 notes')
  expect(unmarked()).toEqual([])
  await press(new RegExp(`^${wide('Delete')}`))
  says('Delete?')
  await press(new RegExp(`^${wide('Edit')}`))
  says('Edit note')
  expect(unmarked()).toEqual([])

  fireEvent.change(screen.getByRole('textbox', { name: wide('Link') }), { target: { value: 'http://x.dev' } })
  await press(new RegExp(wide('Add an end')))
  await press(new RegExp(wide('1 day')))
  await press(new RegExp(`^${wide('Save')}`))
  says('Links must start with https://')
  expect(unmarked()).toEqual([])
})
