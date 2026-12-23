import { create } from '@bufbuild/protobuf'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { forgetWorkspace, recallSchema, recallWorkspace, rememberSchema, rememberWorkspace } from './remembered'

const org = create(OrgSchema, { id: 'org-a', displayName: 'Org A', role: OrgRole.ADMIN })
const projects = [
  create(ProjectSchema, { id: 'p1', orgId: 'org-a', displayName: 'First', reportingTimezone: 'Asia/Tokyo' }),
]
const schema = create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: 12n }] })

const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null')

describe('what the last visit left open', () => {
  it('comes back as the server sent it', () => {
    rememberWorkspace('cust-1', { org, projects })
    rememberSchema('cust-1', 'p1', schema)

    expect(recallWorkspace('cust-1', 'org-a')).toEqual({ org, projects })
    expect(recallSchema('cust-1', 'p1')).toEqual(schema)
  })

  it('is only for its own customer, org and project', () => {
    rememberWorkspace('cust-1', { org, projects })
    rememberSchema('cust-1', 'p1', schema)

    expect(recallWorkspace('cust-2', 'org-a')).toBeNull()
    expect(recallWorkspace(undefined, 'org-a')).toBeNull()
    expect(recallWorkspace('cust-1', 'org-b')).toBeNull()
    expect(recallSchema('cust-2', 'p1')).toBeNull()
    expect(recallSchema('cust-1', 'p2')).toBeNull()
  })

  it('reads past a field another build added, and counts as nothing when it can’t be read', () => {
    rememberWorkspace('cust-1', { org, projects })
    const kept = stored('pug:workspace')
    const rewrite = (value: unknown) => localStorage.setItem('pug:workspace', JSON.stringify(value))

    rewrite({ ...kept, org: { ...kept.org, plan: 'growth' } })
    expect(recallWorkspace('cust-1', 'org-a')).toEqual({ org, projects })
    rewrite({ ...kept, projects: undefined })
    expect(recallWorkspace('cust-1', 'org-a')).toBeNull()
    localStorage.setItem('pug:workspace', '{"customerId":')
    expect(recallWorkspace('cust-1', 'org-a')).toBeNull()
  })

  it('forgets the event list along with the workspace', () => {
    rememberWorkspace('cust-1', { org, projects })
    rememberSchema('cust-1', 'p1', schema)

    forgetWorkspace()

    expect(stored('pug:workspace')).toBeNull()
    expect(stored('pug:overviewSchema')).toBeNull()
  })

  it('drops an older copy that nothing usable replaces', () => {
    const events = Array.from({ length: 20_000 }, (_, i) => ({ name: `a_long_custom_event_name_${i}`, count: 1n }))
    for (const next of [{ events: [] }, { events }]) {
      rememberSchema('cust-1', 'p1', schema)
      expect(stored('pug:overviewSchema')).not.toBeNull()
      rememberSchema('cust-1', 'p1', create(GetFilterSchemaResponseSchema, next))
      expect(stored('pug:overviewSchema')).toBeNull()
    }

    rememberWorkspace('cust-1', { org, projects })
    rememberWorkspace('cust-1', { org, projects: [] })
    expect(stored('pug:workspace')).toBeNull()
  })

  it('drops an older copy, and throws nothing, when storage is full', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rememberWorkspace('cust-1', { org, projects })
    const refusal = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    onTestFinished(() => refusal.mockRestore())

    rememberWorkspace('cust-1', { org: create(OrgSchema, { id: 'org-b' }), projects })
    expect(stored('pug:workspace')).toBeNull()
  })
})
