import { destroy } from '@pug-sh/browser'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// With the SDK itself, since it is what remembers a "no" from one page load to the next.

// What left the browser. The names of the events and the people are readable in it.
const requests: Promise<string>[] = []
const allSent = async () => (await Promise.all(requests)).join('\n')
const keep = (body?: BodyInit | null) => requests.push(new Response(body).text())

const storedKeys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
const allStored = () => storedKeys().map(key => localStorage.getItem(key))

const openPage = async () => {
  vi.resetModules()
  const pug = await import('./pug')
  pug.initAnalytics()
  return pug
}

// Sends what still waits, as a page does when it is closed.
const closePage = destroy

beforeEach(() => {
  requests.length = 0
  localStorage.clear()
  vi.stubEnv('VITE_PUG_PROJECT_ID', 'p1')
  vi.stubEnv('VITE_PUG_PUBLIC_KEY', 'key')
  // happy-dom calls itself automated, and there we send nothing at all.
  vi.spyOn(navigator, 'webdriver', 'get').mockReturnValue(false)
  vi.spyOn(navigator, 'sendBeacon').mockImplementation((_url, body) => keep(body) > 0)
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    keep(init.body)
    return new Response(null, { headers: { 'content-type': 'application/proto' } })
  })
})

afterEach(() => {
  closePage()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('is silent from the first event on when an account that opted out comes back', async () => {
  const visit = await openPage()
  visit.setAnalyticsOptOut(true)
  closePage()

  const next = await openPage()
  next.trackEvent('came_back')
  // Then somebody else signs in here.
  next.setAnalyticsOptOut(false)
  next.trackEvent('somebody_else')
  closePage()

  expect(await allSent()).toContain('somebody_else')
  expect(await allSent()).not.toContain('came_back')
})

it('throws away what waited for the answer, and forgets who it was', async () => {
  const visit = await openPage()
  visit.identifyCustomer('cust-1', {})
  await vi.waitFor(async () => expect(await allSent()).toContain('cust-1'))
  expect(allStored().join()).toContain('cust-1')

  visit.trackEvent('before_the_answer')
  visit.setAnalyticsOptOut(true)
  closePage()

  expect(await allSent()).not.toContain('before_the_answer')
  expect(allStored().join()).not.toContain('cust-1')
})

it('forgets who it was, even where the server answers after the opt-out', async () => {
  let answer!: () => void
  const onItsWay = new Promise<void>(resolve => {
    answer = resolve
  })
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    keep(init.body)
    await onItsWay
    return new Response(null, { headers: { 'content-type': 'application/proto' } })
  })
  const setItem = vi.spyOn(localStorage, 'setItem')

  const visit = await openPage()
  visit.identifyCustomer('cust-1', {})
  await vi.waitFor(async () => expect(await allSent()).toContain('cust-1'))
  visit.setAnalyticsOptOut(true)
  answer()

  // The SDK stores the ID once it has the answer, whatever was said in between.
  await vi.waitFor(() => expect(setItem.mock.calls.join()).toContain('cust-1'))
  expect(allStored().join()).not.toContain('cust-1')
})

it('leaves no trace of the question in the browser of anybody else', async () => {
  const visit = await openPage()
  const keys = storedKeys()
  visit.setAnalyticsOptOut(false)
  expect(storedKeys()).toEqual(keys)
})
