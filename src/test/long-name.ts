import { expect } from 'vitest'

// A chip clips what doesn't fit, and its × comes last. happy-dom lays nothing out, so this checks what decides which part
// gives way: the name may shrink, and so may what holds it, while everything else before the × keeps its width.
export const expectToGiveWay = (name: HTMLElement) => {
  expect(name.classList).toContain('truncate')
  expect(name.title).toBe(name.textContent)

  const parts = [...name.closest('.overflow-hidden.h-7')!.children]
  expect(parts.pop()!.querySelector('svg')).toBeTruthy()
  for (const part of parts) {
    expect(part.classList).toContain(part.querySelector('.truncate') ? 'min-w-0' : 'shrink-0')
  }
}
