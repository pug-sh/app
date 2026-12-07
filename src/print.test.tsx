import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import type { Window as HappyDOMWindow } from 'happy-dom'
import { toast } from 'sonner'
import { afterEach, expect, it } from 'vitest'
import { Toaster } from '@/components/ui/sonner'

// What a browser applies when it prints: the `@media print` block that ends index.css. Vitest loads no CSS, so the
// block is read from the file, and happy-dom applies it once its media type is print.
const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8')
const PRINT_RULES = css.slice(css.lastIndexOf('@media print {'))
const device = () => (document.defaultView as unknown as HappyDOMWindow).happyDOM.settings.device

afterEach(() => {
  device().mediaType = 'screen'
  document.getElementById('print-rules')?.remove()
  toast.dismiss()
})

const printing = () => {
  const style = document.createElement('style')
  style.id = 'print-rules'
  style.textContent = PRINT_RULES
  document.head.append(style)
  device().mediaType = 'print'
}

// The app renders into #root, where the print rules keep everything but what they name.
const inRoot = () => document.body.appendChild(Object.assign(document.createElement('div'), { id: 'root' }))
const displayOf = (element: Element) => getComputedStyle(element).display

// Sonner draws its toasts in place, inside #root, and fixed, so Chrome would stamp one on every page.
it('leaves a toast off the print, as it does the sidebar', async () => {
  printing()
  render(
    <>
      <div data-slot="sidebar">Sidebar</div>
      <main>Session</main>
      <Toaster />
    </>,
    { container: inRoot() },
  )
  toast('Copy failed')
  const toaster = (await screen.findByText('Copy failed')).closest('[data-sonner-toaster]')
  expect(toaster).not.toBeNull()
  expect(displayOf(screen.getByText('Sidebar'))).toBe('none')
  expect(displayOf(screen.getByText('Session'))).toBe('block')
  expect(displayOf(toaster as Element)).toBe('none')
})
