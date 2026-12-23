import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, expect, it, vi } from 'vitest'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { showEverything } from '@/test/on-screen'

const engine = vi.hoisted(() => ({ loaded: false }))

vi.mock('@bufbuild/protovalidate', async importOriginal => {
  engine.loaded = true
  return importOriginal()
})

const Overview = (await import('./index.page')).default
// The shell, whose imports every page pays for.
await import('@/App')
await import('@/components/layout/sidebar')

afterEach(() => vi.unstubAllGlobals())

// It is slow to start. The transport is real here, since it runs the check on a save.
it('opens both views without the rules engine, and the shell around them', async () => {
  const fetch = vi.fn(async (url: string) => {
    const body = url.endsWith('/GetFilterSchema') ? { events: [{ name: 'page_view', count: '1' }] } : {}
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetch)
  showEverything()
  const queries = () => fetch.mock.calls.filter(([url]) => url.endsWith('/Query')).length
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName: 'Test' }))
  render(
    <Provider store={store}>
      <Overview />
    </Provider>,
  )

  await waitFor(() => expect(queries()).toBeGreaterThan(5))
  const traffic = queries()
  fireEvent.click(screen.getByText('view'))
  fireEvent.click(screen.getByText('Product analytics'))
  await waitFor(() => expect(queries()).toBeGreaterThan(traffic + 5))

  expect(engine.loaded).toBe(false)
})
