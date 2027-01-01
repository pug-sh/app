import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'

const { getFilterSchema, listApiKeys, writeText } = vi.hoisted(() => ({
  getFilterSchema: vi.fn(),
  listApiKeys: vi.fn(),
  writeText: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({ listApiKeys }),
    insightsRPCAtom: atom({ getFilterSchema }),
  }
})
vi.mock('./traffic-analytics-mode', () => ({ default: () => <div data-testid="dashboard" /> }))

const Overview = (await import('./index.page')).default

const events = (...names: string[]) =>
  create(GetFilterSchemaResponseSchema, { events: names.map(name => ({ name, count: BigInt(1) })) })

const open = async (displayName = 'Acme') => {
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName }))
  const page = (
    <Provider store={store}>
      <Overview />
    </Provider>
  )
  await act(async () => void render(page))
}
const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const status = () => screen.getByRole('status').textContent
const pick = (platform: string) => fireEvent.click(screen.getByRole('button', { name: platform }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  getFilterSchema.mockReset().mockResolvedValue(events())
  listApiKeys.mockReset().mockResolvedValue({ apiKeys: [] })
  writeText.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  localStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'clipboard')
  Reflect.deleteProperty(document, 'startViewTransition')
})

it('shows the first event for a moment before the dashboard takes its place', async () => {
  await open()
  expect(status()).toContain('Pug is listening')

  getFilterSchema.mockResolvedValue(events('page_view'))
  await after(5000)
  expect(status()).toContain('Your first event is in')
  expect(status()).toContain('page_view')
  expect(screen.queryByTestId('dashboard')).toBeNull()

  await after(3000)
  expect(screen.queryByTestId('dashboard')).not.toBeNull()
})

it('hands over quietly in a tab somebody has just left', async () => {
  // A hidden tab skips the fade and rejects `ready`. Vitest fails a run on a rejection that nobody handles.
  const startViewTransition = (update: () => void) => {
    update()
    return { ready: Promise.reject(new DOMException('hidden', 'InvalidStateError')) }
  }
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: startViewTransition })
  await open()

  getFilterSchema.mockResolvedValue(events('page_view'))
  await after(5000)
  await after(3000)
  expect(screen.queryByTestId('dashboard')).not.toBeNull()
})

it('opens the dashboard at once in a project that had events already', async () => {
  getFilterSchema.mockResolvedValue(events('page_view'))
  await open()
  expect(screen.queryByTestId('dashboard')).not.toBeNull()
})

it('asks at once when somebody comes back to the tab', async () => {
  await open()
  const asked = getFilterSchema.mock.calls.length

  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  expect(getFilterSchema).toHaveBeenCalledTimes(asked + 1)
})

it("says that Pug can't be reached once two checks in a row have failed", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await open()

  getFilterSchema.mockRejectedValue(new Error('down'))
  await after(5000)
  expect(status()).toContain('Pug is listening')
  await after(5000)
  expect(status()).toContain("Pug can't be reached right now")

  getFilterSchema.mockResolvedValue(events())
  await after(5000)
  expect(status()).toContain('Pug is listening')
})

it('names the project that Pug listens to', async () => {
  await open('Acme')
  expect(screen.queryByText('Acme')).not.toBeNull()
  expect(screen.queryByText('Your site')).toBeNull()
})

it.each([
  ['Web', 'Your site'],
  ['Android', 'Your app'],
  ['Node', 'Your server'],
])('says what it listens to on %s while the project has no name of its own', async (platform, name) => {
  await open('default')
  pick(platform)
  expect(screen.queryByText(name)).not.toBeNull()
  expect(screen.queryByText('default')).toBeNull()
})

it('ticks a step once its code is copied, and not when the copy failed', async () => {
  await open()
  const copyFirst = () => act(async () => void fireEvent.click(screen.getAllByRole('button', { name: 'Copy' })[0]))

  writeText.mockRejectedValueOnce(new Error('denied'))
  await copyFirst()
  expect(screen.queryByText('1')).not.toBeNull()

  await copyFirst()
  expect(screen.queryByText('1')).toBeNull()
  expect(screen.queryByText('2')).not.toBeNull()
})

it('opens on the platform picked last time', async () => {
  localStorage.setItem('pug:setupPlatform', '"android"')
  await open()
  expect(screen.getByRole('button', { name: 'Android' }).getAttribute('aria-pressed')).toBe('true')
})

it('opens on the web where the platform picked last time is gone', async () => {
  localStorage.setItem('pug:setupPlatform', '"cobol"')
  await open()
  expect(screen.getByRole('button', { name: 'Web' }).getAttribute('aria-pressed')).toBe('true')
})

it('hands a coding agent a prompt with the project in it, and ticks what the agent will do', async () => {
  await open()
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' })))

  expect(writeText.mock.lastCall?.[0]).toContain('Project ID: p1')
  expect(screen.queryByText('2')).toBeNull()
  expect(screen.queryByText('3')).not.toBeNull()
})

it('leaves the private key to whoever gave an agent the prompt for a server', async () => {
  await open()
  pick('Node')
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' })))

  expect(writeText.mock.lastCall?.[0]).toContain('PUG_API_KEY')
  expect(screen.queryByText('1')).toBeNull()
  expect(screen.queryByText('2')).not.toBeNull()
})

it("shows a coding agent's prompt just as it is copied", async () => {
  await open()
  const read = screen.getByRole('button', { name: 'Read prompt' })
  expect(read.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(read)
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Copy prompt' })))

  const shown = document.getElementById(read.getAttribute('aria-controls') ?? '')
  const lines = [...(shown?.querySelectorAll('p') ?? [])].map(line => line.textContent)
  expect(lines.join('\n')).toBe(writeText.mock.lastCall?.[0])
})

it("withholds the prompt while the project's key is on its way, but not from a server, which needs none", async () => {
  listApiKeys.mockReturnValue(new Promise(() => {}))
  await open()
  const isOff = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Copy prompt' }).disabled
  expect(isOff()).toBe(true)
  pick('Node')
  expect(isOff()).toBe(false)
})
