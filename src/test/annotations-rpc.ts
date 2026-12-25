import { vi } from 'vitest'

// What a test's mocks of '@/api/rpc' and the charts' ParentSize read. Apart from note-charts.tsx, whose own imports
// wait for those mocks.
export const rpc = { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), compare: vi.fn() }
export const size = { width: 800, height: 400 }
