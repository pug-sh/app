import { vi } from 'vitest'

// What a test's mocks of '@/api/rpc' and '@/analytics/pug' read, beside goals-rpc.ts. Apart from ideas.tsx, whose own
// imports wait for those mocks.
export const ideasRPC = {
  // None, for the pages that only ask along with something else.
  list: vi.fn((): Promise<unknown> => Promise.resolve({ ideas: [] })),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  test: vi.fn(),
  startTry: vi.fn(),
  stopTry: vi.fn(),
  // Nobody, for the tests that are about something else.
  listJourneys: vi.fn((): Promise<unknown> => Promise.resolve({ journeys: [], nextPageToken: '' })),
  // Nothing, as where pug doesn't look by itself.
  listSearches: vi.fn((): Promise<unknown> => Promise.resolve({ searches: [], searching: false })),
  get: vi.fn(),
}
