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
    expect(fetchPage.mock.calls).toEqual([['', 1000]])
  })

  it('follows the cursor until the feed ends', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(pageOf(1000, 't1'))
      .mockResolvedValueOnce(pageOf(1000, 't2'))
      .mockResolvedValueOnce(pageOf(10, ''))
    const { events, truncated } = await loadSession(fetchPage)
    expect(fetchPage.mock.calls).toEqual([
      ['', 1000],
      ['t1', 1000],
      ['t2', 1000],
    ])
    expect(events).toHaveLength(2010)
    expect(truncated).toBe(false)
  })

  it('stops at 5,000 events and says the start is cut', async () => {
    const fetchPage = vi.fn(async (_token: string, size: number) => pageOf(size, 'more'))
    const { events, truncated } = await loadSession(fetchPage)
    expect(SESSION_EVENT_CAP).toBe(5000)
    expect(fetchPage).toHaveBeenCalledTimes(6)
    expect(fetchPage).toHaveBeenLastCalledWith('more', 1)
    expect(events).toHaveLength(5000)
    expect(truncated).toBe(true)
  })

  it('does not call a session of exactly 5,000 events cut', async () => {
    const fetchPage = vi.fn()
    for (const token of ['a', 'b', 'c', 'd', 'e']) fetchPage.mockResolvedValueOnce(pageOf(1000, token))
    fetchPage.mockResolvedValueOnce(pageOf(0, ''))
    const { events, truncated } = await loadSession(fetchPage)
    expect(fetchPage).toHaveBeenLastCalledWith('e', 1)
    expect(events).toHaveLength(5000)
    expect(truncated).toBe(false)
  })

  it('fails as a whole when a later page fails', async () => {
    const fetchPage = vi.fn().mockResolvedValueOnce(pageOf(1000, 't1')).mockRejectedValueOnce(new Error('offline'))
    await expect(loadSession(fetchPage)).rejects.toThrow('offline')
  })
})
