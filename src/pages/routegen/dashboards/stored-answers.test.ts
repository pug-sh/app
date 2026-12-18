import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { answerAge, isOld, replaceIfOld } from './stored-answers'

// 23:30 in Kolkata: the project's day ends half an hour later, before the hour a day's answer keeps.
const ran = timestampFromDate(new Date('2026-12-18T18:00:00Z'))

describe('answerAge', () => {
  it('ages an answer by its granularity', () => {
    expect(answerAge(ran, Granularity.DAY, false, 'Asia/Kolkata')?.oldAt).toEqual(new Date('2026-12-18T19:00:00Z'))
  })

  it("ages a window that moves on with the day at the project's midnight", () => {
    expect(answerAge(ran, Granularity.DAY, true, 'Asia/Kolkata')?.oldAt).toEqual(new Date('2026-12-18T18:30:00Z'))
  })

  it('never ages an answer by the minute, which is never stored', () => {
    expect(isOld(answerAge(ran, Granularity.MINUTE, true, 'Asia/Kolkata'), Date.parse('2027-01-01'))).toBe(false)
  })
})

describe('replaceIfOld', () => {
  const signal = new AbortController().signal
  const old = { age: { computedAt: new Date(0), oldAt: new Date(0) } }
  const fresh = { age: { computedAt: new Date() } }

  it('shows an old answer while it asks for a newer one', async () => {
    const show = vi.fn()
    expect(await replaceIfOld(old, async () => fresh, { signal, show })).toBe(fresh)
    expect(show).toHaveBeenCalledWith(old)
  })

  it('keeps an old answer up when the newer one fails, and logs why', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = new Error('down')
    expect(await replaceIfOld(old, () => Promise.reject(down), { signal, show: vi.fn() })).toBe(old)
    expect(logged).toHaveBeenCalledWith(expect.any(String), down)
  })

  it('passes on a not found, which is an answer and not a failure', async () => {
    const gone = new ConnectError('gone', Code.NotFound)
    await expect(replaceIfOld(old, () => Promise.reject(gone), { signal, show: vi.fn() })).rejects.toBe(gone)
  })

  it("doesn't ask again for an answer that isn't old", async () => {
    const again = vi.fn()
    expect(await replaceIfOld(fresh, again, { signal, show: vi.fn() })).toBe(fresh)
    expect(again).not.toHaveBeenCalled()
  })
})
