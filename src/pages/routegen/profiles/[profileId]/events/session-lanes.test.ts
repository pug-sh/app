import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { computeSessionLanes } from './index.page'

const event = (sessionId: string, referrerDomain = '') =>
  create(ActivityEventSchema, { sessionId, autoProperties: { $referrerDomain: referrerDomain } })
const passive = (sessionId: string) => create(ActivityEventSchema, { sessionId, passive: true })
const byAssistant = (sessionId: string, clientName = '') =>
  create(ActivityEventSchema, { sessionId, kind: 'mcp_tool_called', customProperties: { clientName } })

describe('session lane referrer', () => {
  // Ordered newest-first, as the feed returns them.
  it("takes each lane's own entry event, not the newest one", () => {
    const lanes = computeSessionLanes([
      event('s1', ''),
      event('s2', ''),
      event('s1', 'google.com'),
      event('s2', 'bing.com'),
    ])
    expect(lanes.map(l => [l.sessionId, l.referrer])).toEqual([
      ['s1', 'google.com'],
      ['s2', 'bing.com'],
    ])
  })
})

describe('session lane labels', () => {
  it('keeps a one-event lane clear of the lane it interleaves', () => {
    const lanes = computeSessionLanes([event('s1'), event('s1'), event('s2'), event('s1'), event('s1'), event('s1')])
    for (const lane of lanes) {
      expect(lane.labelIdx).toBeGreaterThanOrEqual(lane.firstIdx)
      expect(lane.labelIdx).toBeLessThanOrEqual(lane.lastIdx)
    }
    const [a, b] = lanes.map(l => l.labelIdx)
    expect(Math.abs(a - b)).toBeGreaterThan(1)
  })

  // Three events leave nowhere to put two labels a clear row apart.
  it('drops the referrer when a label lands next to another', () => {
    const lanes = computeSessionLanes([event('s1'), event('s2', 'bing.com'), event('s1', 'google.com')])
    expect(lanes.map(l => l.referrer)).toEqual([undefined, undefined])
  })
})

// It can come while they aren't there, so it counts in no session.
describe('passive events', () => {
  it('have no lane, and make none longer', () => {
    const lanes = computeSessionLanes([
      passive('visit'),
      event('visit'),
      passive('push-1'),
      event('visit', 'google.com'),
      passive('visit'),
      passive('push-2'),
    ])
    expect(lanes.map(({ sessionId, firstIdx, lastIdx }) => [sessionId, firstIdx, lastIdx])).toEqual([['visit', 1, 3]])
    expect(lanes[0].referrer).toBe('google.com')
  })
})

// The rest of a session can be on another day, on the next page or behind a filter.
describe('what an assistant did', () => {
  it("has the server's name for it on its lane, whatever the events there look like", () => {
    const lanes = computeSessionLanes(
      [byAssistant('chat'), byAssistant('visit', 'claude-ai'), byAssistant('chat', 'claude-ai')],
      new Map([['chat', { name: 'openai-mcp' }]]),
    )
    expect(lanes.map(({ sessionId, assistant }) => [sessionId, assistant?.name])).toEqual([
      ['chat', 'openai-mcp'],
      ['visit', undefined],
    ])
  })
})
