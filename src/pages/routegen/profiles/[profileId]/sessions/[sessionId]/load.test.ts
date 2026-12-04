import { describe, expect, it, vi } from 'vitest'
import { loadSession, SESSION_EVENT_CAP } from './load'
import { ev } from './test-events'

const pageOf = (size: number, nextPageToken: string) => ({
  events: Array.from({ length: size }, (_, i) => ev(i, 'scroll')),
  nextPageToken,
})

describe('loadSession', () => {
  it('reads one page when the session fits in it', async () => {
    const fetchPage = vi.fn().mockResolvedValueOnce(pageOf(3, ''))
    expect(await loadSession(fetchPage)).toMatchObject({ truncated: false })
    expect(fetchPage.mock.calls).toEqual([['']])
  })

  it('follows the cursor until the feed ends', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(pageOf(1000, 't1'))
      .mockResolvedValueOnce(pageOf(1000, 't2'))
      .mockResolvedValueOnce(pageOf(10, ''))
    const { events, truncated } = await loadSession(fetchPage)
    expect(fetchPage.mock.calls).toEqual([[''], ['t1'], ['t2']])
    expect(events).toHaveLength(2010)
    expect(truncated).toBe(false)
  })

  it('stops at 5,000 events and says the start is cut', async () => {
    const fetchPage = vi.fn().mockImplementation(async () => pageOf(1000, 'more'))
    const { events, truncated } = await loadSession(fetchPage)
    expect(SESSION_EVENT_CAP).toBe(5000)
    expect(fetchPage).toHaveBeenCalledTimes(5)
    expect(events).toHaveLength(5000)
    expect(truncated).toBe(true)
  })

  it('does not call a session of exactly 5,000 events cut', async () => {
    const fetchPage = vi.fn()
    for (const token of ['a', 'b', 'c', 'd', '']) fetchPage.mockResolvedValueOnce(pageOf(1000, token))
    expect((await loadSession(fetchPage)).truncated).toBe(false)
  })

  it('fails as a whole when a later page fails', async () => {
    const fetchPage = vi.fn().mockResolvedValueOnce(pageOf(1000, 't1')).mockRejectedValueOnce(new Error('offline'))
    await expect(loadSession(fetchPage)).rejects.toThrow('offline')
  })
})
