import { vi } from 'vitest'

// What a test's mocks of '@/api/rpc' and '@/analytics/pug' read, beside goals-rpc.ts. Apart from ideas.tsx, whose own
// imports wait for those mocks.
export const ideasRPC = {
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  test: vi.fn(),
}
