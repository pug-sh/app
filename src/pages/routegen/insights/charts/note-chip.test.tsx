import { act, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { memo } from 'react'
import { afterEach, expect, it } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import { Origin } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { compiledThemeAtom, themeModeAtom } from '@/data/theme.atoms'
import { pugDataPalette, setSeriesPalette } from '@/lib/event-colors'
import { categoryColor } from '@/lib/note-categories'
import { CategoryToggle, NoteChip } from './note-chip'

const faceIn = (container: HTMLElement) => container.querySelector('[data-chip-face]') as HTMLElement

afterEach(() => setSeriesPalette(pugDataPalette('light')))

it.each([
  ["a person's chip has a solid ring", Origin.PERSON, '1f680', false],
  ["a burst's chip has a dashed one", Origin.BURST, '1f916', true],
])("%s, in the category's color", (_name, origin, stem, dashed) => {
  const { container } = render(<NoteChip note={{ emoji: '', category: Category.RELEASE, origin }} />)

  const face = faceIn(container)
  expect(face.style.borderColor).toBe(categoryColor(Category.RELEASE))
  expect(face.classList.contains('border-dashed')).toBe(dashed)
  expect(face.querySelector('img')?.getAttribute('src')).toBe(`/twemoji/${stem}.svg`)
})

// A stack's faces overlap, and a range's bar runs behind its chip.
it('is fainter when it is muted, and lets nothing behind it through', () => {
  const { container } = render(
    <NoteChip muted note={{ emoji: '', category: Category.RELEASE, origin: Origin.PERSON }} />,
  )

  const face = faceIn(container)
  expect(face.style.borderColor).toBe(`${categoryColor(Category.RELEASE)}99`)
  expect(face.querySelector('img')?.classList.contains('opacity-60')).toBe(true)
  expect(face.classList.contains('bg-background')).toBe(true)
  expect([face.style.opacity, face.className.includes('opacity')]).toEqual(['', false])
})

// The rail's chips are memoized, and their color is no CSS variable.
it('takes the color of a theme picked while it shows', () => {
  const store = createStore()
  const Kept = memo(() => <NoteChip note={{ emoji: '', category: Category.RELEASE, origin: Origin.PERSON }} />)
  store.set(themeModeAtom, 'light')
  const { container } = render(
    <Provider store={store}>
      <Kept />
    </Provider>,
  )
  const light = faceIn(container).style.borderColor

  act(() => {
    store.set(themeModeAtom, 'dark')
    // As App does while it renders.
    setSeriesPalette(store.get(compiledThemeAtom).data)
  })

  expect(faceIn(container).style.borderColor).toBe(categoryColor(Category.RELEASE))
  expect(faceIn(container).style.borderColor).not.toBe(light)
})

it('a picked category has a check, so more than its color tells', () => {
  render(
    <>
      <CategoryToggle category={Category.RELEASE} picked onClick={() => {}} />
      <CategoryToggle category={Category.INCIDENT} picked={false} onClick={() => {}} />
    </>,
  )

  expect(screen.getByRole('button', { name: 'Release', pressed: true }).querySelector('svg')).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Incident', pressed: false }).querySelector('svg')).toBeNull()
})
