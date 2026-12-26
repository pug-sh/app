import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tap } from '@/test/tap'
import { useTakeBack } from './use-take-back'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const List = ({ onEdit, onRemove }: { onEdit?: () => void; onRemove?: () => void }) => {
  const [asking, setAsking] = useState<string | null>(null)
  const question = useTakeBack(asking !== null, () => setAsking(null))
  return ['Pricing', 'Signup'].map(name => (
    <section key={name} onMouseLeave={() => setAsking(null)}>
      <p>{name}</p>
      <button type="button" onClick={onEdit}>
        Edit {name}
      </button>
      {asking === name ? (
        <button ref={question} type="button" onClick={onRemove}>
          <span>Remove?</span>
        </button>
      ) : (
        <button type="button" onClick={() => setAsking(name)}>
          Remove {name}
        </button>
      )}
    </section>
  ))
}
const button = (name: string) => screen.getByRole('button', { name })
const asksAbout = () => screen.queryByText('Remove?')?.closest('section')?.firstChild?.textContent
const wait = () => act(() => vi.advanceTimersByTime(1000))

const pressWithoutClick = (on: Element) => {
  fireEvent.pointerDown(on)
  fireEvent.pointerUp(on)
}

// Whoever listens there keeps every press to themselves.
const keepingPresses = (on: Element) => {
  for (const type of ['pointerdown', 'pointerup', 'click']) on.addEventListener(type, e => e.stopPropagation())
  return on
}
// Plain ground.
const elsewhere = () => keepingPresses(screen.getByText('Signup'))

it('is taken back by a press elsewhere', () => {
  render(<List />)
  tap(button('Remove Pricing'))
  expect(asksAbout()).toBe('Pricing')

  tap(elsewhere())
  expect(asksAbout()).toBeUndefined()
})

it('stays for its own press', () => {
  const onRemove = vi.fn()
  render(<List onRemove={onRemove} />)
  tap(button('Remove Pricing'))

  tap(screen.getByText('Remove?'))
  wait()

  expect(onRemove).toHaveBeenCalledOnce()
  expect(asksAbout()).toBe('Pricing')
})

// It would move from under the finger.
it('goes with the click on a button beside it, not before', () => {
  const onEdit = vi.fn()
  render(<List onEdit={onEdit} />)
  tap(button('Remove Pricing'))

  pressWithoutClick(button('Edit Pricing'))
  expect(asksAbout()).toBe('Pricing')

  fireEvent.click(button('Edit Pricing'))
  expect(asksAbout()).toBeUndefined()
  expect(onEdit).toHaveBeenCalledOnce()
})

it('goes a moment after a press that gets no click', () => {
  render(<List />)
  tap(button('Remove Pricing'))

  pressWithoutClick(elsewhere())
  wait()

  expect(asksAbout()).toBeUndefined()
})

// It would go from under the finger.
it.each(['Remove?', 'Edit Pricing'])('stays while "%s" is pressed right after a press that got no click', name => {
  render(<List />)
  tap(button('Remove Pricing'))
  pressWithoutClick(elsewhere())

  fireEvent.pointerDown(keepingPresses(button(name)))
  wait()

  expect(asksAbout()).toBe('Pricing')
})

it('stays through a scroll, which can bring the rest of it into view', () => {
  render(<List />)
  tap(button('Remove Pricing'))

  fireEvent.pointerDown(elsewhere())
  fireEvent.pointerCancel(elsewhere())
  wait()

  expect(asksAbout()).toBe('Pricing')
})

it('is asked about the next one once that is pressed, and stays there', () => {
  render(<List />)
  tap(button('Remove Pricing'))

  tap(button('Remove Signup'))
  wait()

  expect(asksAbout()).toBe('Signup')
})

it('stays when it is asked again right after a press', () => {
  render(<List />)
  tap(button('Remove Pricing'))
  pressWithoutClick(elsewhere())
  fireEvent.mouseLeave(screen.getByText('Pricing').closest('section') as Element)

  tap(button('Remove Pricing'))
  wait()

  expect(asksAbout()).toBe('Pricing')
})

const SOURCES = import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/*.test.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

// Asked by a button in red, before it acts.
it('has the ref on every such question', () => {
  const questions = Object.entries(SOURCES).flatMap(([path, source]) =>
    (source.match(/<(button|Button)\b[\s\S]*?<\/\1>/g) ?? [])
      .filter(element => element.includes('text-negative') && /\?(<\/Trans>|`)/.test(element))
      .map(element => ({ path, hasRef: /\bref=/.test(element) })),
  )
  expect(questions.length).toBeGreaterThan(5)
  expect(questions.filter(({ hasRef }) => !hasRef)).toEqual([])
})
