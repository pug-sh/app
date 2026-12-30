import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ReactNode, useRef, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { reportError, toastError, capture, compose, downloadBlob } = vi.hoisted(() => ({
  reportError: vi.fn(),
  toastError: vi.fn(),
  capture: vi.fn(),
  compose: vi.fn(),
  downloadBlob: vi.fn(),
}))

vi.mock('@/analytics/sentry', () => ({ reportError }))
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }))
vi.mock('@/lib/capture-chart', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/capture-chart')>()),
  captureElementToImage: capture,
  composeShareCard: compose,
  downloadBlob,
  loadBrandLogo: async () => null,
}))

const { ExportRefused } = await import('@/lib/capture-chart')
const { ShareChartButton } = await import('./share-chart-button')

const Chart = ({
  title = 'Signups',
  link,
  noPicture = false,
}: {
  title?: string
  link?: (title: string) => ReactNode
  noPicture?: boolean
}) => {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <>
      <div ref={ref}>chart</div>
      <ShareChartButton
        targetRef={noPicture ? undefined : ref}
        defaultTitle={title}
        meta="Last 7 days"
        fallbackName="signups"
        link={link}
      />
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

it.each([
  ['Signups & trials', 'signups-trials'],
  ['Регистрации за июнь', 'регистрации-за-июнь'],
  ['हिन्दी रिपोर्ट', 'हिन्दी-रिपोर्ट'],
  ['🚀', 'signups'],
])('names the file after a chart called %s', async (title, name) => {
  capture.mockResolvedValue({})
  compose.mockResolvedValue(new Blob())
  render(<Chart title={title} />)
  fireEvent.click(screen.getByRole('button', { name: 'Share' }))
  await screen.findByAltText('Share card preview')
  fireEvent.click(screen.getByRole('button', { name: /Download/ }))
  expect(downloadBlob.mock.lastCall?.[1]).toContain(name)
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

describe('with a link to offer', () => {
  // Counts what was done to it, so a second one would start again.
  const Link = ({ title }: { title: string }) => {
    const [count, setCount] = useState(0)
    return <button type="button" onClick={() => setCount(count + 1)}>{`${title}, pressed ${count}`}</button>
  }
  const link = (title: string) => <Link title={title} />
  const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))
  const preview = () => screen.queryByAltText('Share card preview')

  beforeEach(() => {
    capture.mockReset().mockResolvedValue({})
    compose.mockReset().mockResolvedValue(new Blob())
  })

  it('takes a picture only once one is asked for', async () => {
    render(<Chart link={link} />)
    await press('Share')
    expect(screen.getByRole('button', { name: 'Signups, pressed 0' })).toBeTruthy()
    expect(capture).not.toHaveBeenCalled()

    await press('Picture')
    await waitFor(() => expect(preview()).toBeTruthy())
    expect(screen.queryByRole('button', { name: /pressed/ })).toBeNull()
  })

  it('gives both the title that was typed, and a link always one', async () => {
    render(<Chart link={link} />)
    await press('Share')
    const title = screen.getByLabelText('Title')
    fireEvent.change(title, { target: { value: ' ' } })
    expect(screen.getByRole('button', { name: 'Signups, pressed 0' })).toBeTruthy()
    fireEvent.change(title, { target: { value: 'New sign-ups' } })
    expect(screen.getByRole('button', { name: 'New sign-ups, pressed 0' })).toBeTruthy()

    await press('Picture')
    await waitFor(() => expect(compose.mock.lastCall?.[0].title).toBe('New sign-ups'))
  })

  it('comes back to the same link from the picture', async () => {
    render(<Chart link={link} />)
    await press('Share')
    await press('Signups, pressed 0')
    await press('Picture')
    await press('Link')
    expect(screen.getByRole('button', { name: 'Signups, pressed 1' })).toBeTruthy()
    expect(preview()).toBeNull()
  })

  it('opens on what was chosen last', async () => {
    render(<Chart link={link} />)
    await press('Share')
    await press('Picture')
    fireEvent.keyDown(screen.getByLabelText('Title'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByLabelText('Title')).toBeNull())

    await press('Share')
    expect(screen.getByRole('button', { name: 'Picture' }).getAttribute('aria-pressed')).toBe('true')
    await waitFor(() => expect(preview()).toBeTruthy())
  })

  it('goes back to the link when there is no picture to be had', async () => {
    capture.mockRejectedValue(new ExportRefused('This view is too detailed to export.'))
    render(<Chart link={link} />)
    await press('Share')
    await press('Picture')
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('This view is too detailed to export.'))
    expect(screen.getByRole('button', { name: 'Signups, pressed 0' })).toBeTruthy()
  })

  it('offers no picture of a chart that none can be taken of', async () => {
    render(<Chart link={link} noPicture />)
    await press('Share')
    expect(screen.getByRole('button', { name: 'Signups, pressed 0' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Picture' })).toBeNull()
  })
})
