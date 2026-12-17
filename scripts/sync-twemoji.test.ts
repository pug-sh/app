// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { syncPlan } from './sync-twemoji'

describe('syncPlan', () => {
  it('copies each file to its path, the alias too, and lists every stem in the manifest', () => {
    const plan = syncPlan(['1f680', '1f1ee-1f1f3', '1f441-200d-1f5e8'], [])
    expect(plan.copies).toEqual([
      ['1f680', '1f680.svg'],
      ['1f1ee-1f1f3', 'flags/1f1ee-1f1f3.svg'],
      ['1f441-200d-1f5e8', '1f441-200d-1f5e8.svg'],
      ['1f441-200d-1f5e8', '1f441-fe0f-200d-1f5e8-fe0f.svg'],
    ])
    expect(plan.manifest).toBe('1f1ee-1f1f3\n1f441-200d-1f5e8\n1f441-fe0f-200d-1f5e8-fe0f\n1f680\n')
    expect(plan.removals).toEqual([])
  })

  it('removes every file the release no longer has at that path', () => {
    const existing = ['flags/1f3f4-200d-2620-fe0f.svg', '1f680.svg', 'old.svg']
    const plan = syncPlan(['1f680', '1f3f4-200d-2620-fe0f', '1f441-200d-1f5e8'], existing)
    expect(plan.removals).toEqual(['flags/1f3f4-200d-2620-fe0f.svg', 'old.svg'])
  })

  it('refuses a release without the file an alias copies', () => {
    expect(() => syncPlan(['1f680'], [])).toThrow('1f441-200d-1f5e8')
  })
})
