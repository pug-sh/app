import { render, screen } from '@testing-library/react'
import { Suspense } from 'react'
import { expect, it, vi } from 'vitest'
import { TreemapChart } from './lazy-treemap'

const { reportError } = vi.hoisted(() => ({ reportError: vi.fn() }))
vi.mock('@/analytics/sentry', () => ({ reportError }))
// A chunk is gone from the server once the next release is out, while a tab opened before it stays open.
vi.mock('./treemap-chart', () => {
  throw new Error('gone')
})

it("says in the chart's place that its code can't be loaded, and offers a refresh", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  render(
    <Suspense fallback="Loading">
      <TreemapChart values={[{ name: 'split', value: 1, color: '#2563eb' }]} addsUp className="h-70" />
    </Suspense>,
  )
  expect(await screen.findByText("Couldn't load the chart")).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Refresh page' })).toBeTruthy()
  expect(reportError).toHaveBeenCalledOnce()
})
