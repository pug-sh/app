import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { reportError, toastError, capture, compose } = vi.hoisted(() => ({
  reportError: vi.fn(),
  toastError: vi.fn(),
  capture: vi.fn(),
  compose: vi.fn(),
}))

vi.mock('@/analytics/sentry', () => ({ reportError }))
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }))
vi.mock('@/lib/capture-chart', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/capture-chart')>()),
  captureElementToImage: capture,
  composeShareCard: compose,
  loadBrandLogo: async () => null,
}))

const { ExportRefused } = await import('@/lib/capture-chart')
const { ShareChartButton } = await import('./share-chart-button')

const Chart = () => {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <>
      <div ref={ref}>chart</div>
      <ShareChartButton targetRef={ref} defaultTitle="Signups" meta="Last 7 days" fallbackName="signups" />
    </>
  )
}

const share = () => {
  render(<Chart />)
  fireEvent.click(screen.getByRole('button', { name: 'Share' }))
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

it('shows a view too detailed to capture without reporting it', async () => {
  capture.mockRejectedValue(new ExportRefused('This view is too detailed to export.'))
  share()

  await waitFor(() => expect(toastError).toHaveBeenCalledWith('This view is too detailed to export.'))
  expect(reportError).not.toHaveBeenCalled()
})

it('shows a card too large to draw without reporting it', async () => {
  capture.mockResolvedValue({})
  compose.mockRejectedValue(new ExportRefused('Chart is too large to export.'))
  share()

  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Chart is too large to export.'))
  expect(reportError).not.toHaveBeenCalled()
})

it('reports any other failure, and says so in words of its own', async () => {
  const failure = new Error('canvas tainted')
  capture.mockRejectedValue(failure)
  share()

  await waitFor(() => expect(reportError).toHaveBeenCalledWith(failure))
  expect(toastError).toHaveBeenCalledWith('Could not capture chart image')
})

it('marks its text', async () => {
  speakTestLanguage()
  capture.mockResolvedValue({})
  compose.mockResolvedValue(new Blob())
  render(<Chart />)
  fireEvent.click(screen.getByRole('button', { name: wide('Share') }))

  expect(await screen.findByAltText(wide('Share card preview'))).toBeTruthy()
  // The chart's own.
  expect(unmarkedTexts()).toEqual(['chart'])
  expect(compose.mock.lastCall?.[0].brandPrefix).toBe(wide('Powered by'))
})
