import { vi } from 'vitest'

// What a test's mocks of '@/api/rpc' and '@/analytics/pug' read. Apart from goals.tsx, whose own imports wait for those
// mocks.
export const goalsRPC = {
  list: vi.fn(),
  suggest: vi.fn(),
  preview: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}
export const insightsRPC = { getFilterSchema: vi.fn(), getPropertyValues: vi.fn(), query: vi.fn() }
export const trackFeature = vi.fn()
