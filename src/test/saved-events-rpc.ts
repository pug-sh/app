import { vi } from 'vitest'

// What a test's '@/api/rpc' mock has for saved events. Every method there is, so that a page that opens the form of one
// finds them all.
export const savedEventsRPC = { list: vi.fn(), preview: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() }

// And for the project's events, which that form reads.
export const insightsRPC = { getFilterSchema: vi.fn(), getPropertyValues: vi.fn() }
