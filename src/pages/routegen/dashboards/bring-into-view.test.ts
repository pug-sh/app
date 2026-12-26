import { expect, it, vi } from 'vitest'
import { bringIntoView } from './bring-into-view'

it.each([
  ['smoothly', false, 'smooth'],
  ['at once for people who have asked for less motion', true, 'instant'],
])('moves the page %s', (_, lessMotion, behavior) => {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    query => ({ matches: lessMotion && query === '(prefers-reduced-motion: reduce)' }) as MediaQueryList,
  )
  const element = document.createElement('div')
  const scroll = vi.spyOn(element, 'scrollIntoView')
  bringIntoView(element, 'start')
  expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior })
})
