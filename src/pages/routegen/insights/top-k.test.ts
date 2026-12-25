import { expect, it } from 'vitest'
import { normalizeTopKState } from './top-k'

// The server takes 1 to 100, and ranks 10 where none is set.
it.each([
  [1, 1],
  [8, 8],
  [100, 100],
  [0, 10],
  [101, 10],
  [7.5, 10],
  ['8', 10],
  [undefined, 10],
])('reads a limit of %j as %i', (limit, kept) => expect(normalizeTopKState({ limit }).limit).toBe(kept))
