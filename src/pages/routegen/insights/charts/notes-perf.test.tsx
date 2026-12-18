import { act, fireEvent, waitFor } from '@testing-library/react'
import { type ComponentProps, Profiler, type ReactElement, type ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  chipsDrawn,
  findChips,
  lineChart,
  may,
  personNote,
  plotBox,
  plotOf,
  RISING,
  rangeNote,
  renderChart,
  renderPage,
  startingOn,
  withNotes,
} from '@/test/note-charts'
import type { NoteChip } from './note-chip'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})

// happy-dom reports a chart's size as 0x0, at which it draws nothing.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

// Hears, by the note's id, of every time React draws the face of a chip.
const drawn = vi.hoisted(() => vi.fn())
vi.mock('./note-chip', async importOriginal => {
  const actual = await importOriginal<typeof import('./note-chip')>()
  return {
    ...actual,
    NoteChip: (props: ComponentProps<typeof NoteChip>) => (
      <Profiler id={(props.note as Annotation).id} onRender={drawn}>
        <actual.NoteChip {...props} />
      </Profiler>
    ),
  }
})

afterEach(() => {
  drawn.mockClear()
})

const YEAR = Date.UTC(2025, 0, 1)
const day = (n: number) => new Date(YEAR + n * 86_400_000)

// What keeps it at 60 frames a second on a year of days with all of these.
it('a pointer along the chart draws none of its chips again', async () => {
  const days = Array.from({ length: 365 }, (_, i) => ({ date: day(i), values: [i] }))
  const notes = Array.from({ length: 200 }, (_, i) => personNote(`Note ${i}`, day(i * 1.8).toISOString()))
  const ranges = Array.from({ length: 10 }, (_, i) =>
    rangeNote(`Range ${i}`, day(i * 35 + 2).toISOString(), day(i * 35 + 22).toISOString()),
  )
  const range = { from: day(0), to: day(365) }
  const { container } = await renderChart(OrgRole.MEMBER, [...notes, ...ranges], lineChart(days), range)
  await findChips()
  expect(drawn).toHaveBeenCalled()
  drawn.mockClear()

  const { left, width } = plotBox(container)
  const hovered = new Set<string | undefined>()
  for (let i = 0; i < 50; i++) {
    fireEvent.mouseMove(plotOf(container), { clientX: left + (width * i) / 50 })
    await act(() => new Promise(resolve => requestAnimationFrame(resolve)))
    hovered.add(container.querySelector('.overflow-hidden.rounded-full')?.textContent ?? undefined)
  }

  expect(hovered.size).toBeGreaterThan(10)
  expect(drawn).not.toHaveBeenCalled()
})

// Every chart that comes to a page can change the number with which a chip prints.
it('a chart that joins others on a page draws none of the chips again whose number stays', async () => {
  const notes = [personNote('Launch', '2026-05-01T09:00:00Z'), personNote('Hotfix', '2026-05-05T09:00:00Z')]
  const first = withNotes(lineChart(RISING))
  const page = (second?: ReactElement) => (
    <>
      {first}
      {second}
    </>
  )
  const { redraw } = await renderPage(OrgRole.MEMBER, notes, page())
  await findChips()
  drawn.mockClear()

  await redraw(page(withNotes(lineChart(startingOn(3, 4, 5)), may(3, 6))))

  await waitFor(() => expect(chipsDrawn()).toHaveLength(2))
  expect(new Set(drawn.mock.calls.map(([id]) => id))).toEqual(new Set(['id-Hotfix']))
})
