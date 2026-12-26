import { create } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  forgetWorkspace,
  recallDashboard,
  recallSchema,
  recallWorkspace,
  rememberDashboard,
  rememberSchema,
  rememberWorkspace,
} from './remembered'

const org = create(OrgSchema, { id: 'org-a', displayName: 'Org A', role: OrgRole.ADMIN })
const projects = [
  create(ProjectSchema, { id: 'p1', orgId: 'org-a', displayName: 'First', reportingTimezone: 'Asia/Tokyo' }),
]
const schema = create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: 12n }] })
const dashboard = create(DashboardSchema, {
  id: 'd1',
  displayName: 'Growth',
  updateTime: timestampFromMs(1_766_000_000_123),
  tiles: [{ id: 't1', content: { case: 'insight', value: { spec: { events: [{ event: { kind: 'signup' } }] } } } }],
})

const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null')

describe('what the last visit left open', () => {
  it('comes back as the server sent it', () => {
    rememberWorkspace('cust-1', { org, projects })
    rememberSchema('cust-1', 'p1', schema)
    rememberDashboard('cust-1', 'p1', dashboard)

    expect(recallWorkspace('cust-1', 'org-a')).toEqual({ org, projects })
    expect(recallSchema('cust-1', 'p1')).toEqual(schema)
    expect(recallDashboard('cust-1', 'p1', 'd1')).toEqual(dashboard)
  })

  it('is only for its own customer, org and project', () => {
    rememberWorkspace('cust-1', { org, projects })
    rememberSchema('cust-1', 'p1', schema)
    rememberDashboard('cust-1', 'p1', dashboard)

    expect(recallWorkspace('cust-2', 'org-a')).toBeNull()
    expect(recallWorkspace(undefined, 'org-a')).toBeNull()
    expect(recallWorkspace('cust-1', 'org-b')).toBeNull()
    expect(recallSchema('cust-2', 'p1')).toBeNull()
    expect(recallSchema('cust-1', 'p2')).toBeNull()
    expect(recallDashboard('cust-2', 'p1', 'd1')).toBeNull()
    expect(recallDashboard('cust-1', 'p2', 'd1')).toBeNull()
    expect(recallDashboard('cust-1', 'p1', 'd2')).toBeNull()
  })

  // Such a copy lacks what its build didn't know, with the update time of a dashboard that has it.
  it('is no dashboard that a build with other fields wrote', () => {
    rememberDashboard('cust-1', 'p1', dashboard)
    const kept = stored('pug:dashboard')
    localStorage.setItem('pug:dashboard', JSON.stringify({ ...kept, fields: kept.fields + 1 }))
    expect(recallDashboard('cust-1', 'p1', 'd1')).toBeNull()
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

  it('forgets the event list and the dashboard along with the workspace', () => {
    rememberWorkspace('cust-1', { org, projects })
    rememberSchema('cust-1', 'p1', schema)
    rememberDashboard('cust-1', 'p1', dashboard)

    forgetWorkspace()

    expect(stored('pug:workspace')).toBeNull()
    expect(stored('pug:overviewSchema')).toBeNull()
    expect(stored('pug:dashboard')).toBeNull()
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

    rememberDashboard('cust-1', 'p1', dashboard)
    expect(stored('pug:dashboard')).not.toBeNull()
    rememberDashboard('cust-1', 'p1', { ...dashboard, tiles: [] })
    expect(stored('pug:dashboard')).toBeNull()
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
