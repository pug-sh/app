import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { giveScreenHeight, layOut, watchedSizes } from '@/test/lay-out'
import { useStickyBar } from './use-sticky-bar'

let bar!: ReturnType<typeof useStickyBar>
const Page = () => {
  bar = useStickyBar()
  return (
    <div ref={bar.watch}>
      <Popover>
        <PopoverTrigger>filter</PopoverTrigger>
        <PopoverContent>values</PopoverContent>
      </Popover>
    </div>
  )
}
const open = (height: number, screen: number) => {
  layOut(height, screen)
  return render(<Page />)
}
const resizeWindow = () => act(() => void window.dispatchEvent(new Event('resize')))

it.each([
  ['stays while it takes half of the screen', 400, { sticks: true, below: 400 }],
  ['scrolls away once it takes more', 401, { sticks: false, below: 0 }],
])('%s', (_, height, is) => {
  open(height, 800)
  expect(bar).toMatchObject(is)
})

it('is judged again as its rows come and go', () => {
  open(265, 844)
  expect(bar.sticks).toBe(true)
  layOut(585, 844)
  expect(bar.sticks).toBe(false)
  layOut(265, 844)
  expect(bar).toMatchObject({ sticks: true, below: 265 })
})

it('is judged again as a phone is turned', () => {
  open(265, 844)
  giveScreenHeight(390)
  resizeWindow()
  expect(bar.sticks).toBe(false)
})

// It comes and goes as the page scrolls, and the bar would come and go with it.
it("doesn't mind a phone's address bar", () => {
  open(300, 660)
  vi.stubGlobal('innerHeight', 560)
  resizeWindow()
  expect(bar.sticks).toBe(true)
})

// A filter's editor stays open while its chip grows. It hangs from the chip, and would leave the screen with it.
it('stays where it is while a picker is open in it', async () => {
  open(400, 800)
  fireEvent.click(screen.getByText('filter'))
  await screen.findByText('values')
  layOut(436, 800)
  expect(bar).toMatchObject({ sticks: true, below: 436 })
  fireEvent.click(screen.getByText('filter'))
  await waitFor(() => expect(bar.sticks).toBe(false))
})

it('is left alone once it is gone', async () => {
  const { unmount } = open(265, 844)
  const measured = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
  const picker = screen.getByText('filter')
  unmount()
  measured.mockClear()
  resizeWindow()
  picker.toggleAttribute('data-popup-open')
  await act(async () => {})
  expect(measured).not.toHaveBeenCalled()
  expect(watchedSizes()).toBe(0)
})
