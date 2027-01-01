import { vi } from 'vitest'

// What a test's mock of '@/api/rpc' reads, beside goals-rpc.ts.
export const savedEventsRPC = { list: vi.fn() }
