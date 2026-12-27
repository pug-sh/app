import { type DescMessage, fromJson, type JsonValue, toJson } from '@bufbuild/protobuf'
import { type GetFilterSchemaResponse, GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { type Dashboard, DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { type Org, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { type Project, ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'

// What the last visit left open, so the next one draws before the server answers. Only a head start: the same calls
// still go out, and their answers replace it. Stamped with its customer, as lastProjectAtom is. Sign-out removes it.
const WORKSPACE_KEY = 'pug:workspace'
const SCHEMA_KEY = 'pug:overviewSchema'
const DASHBOARD_KEY = 'pug:dashboard'

// About a tenth of what the browser stores for all of Pug.
const MAX_LENGTH = 500_000

export type RememberedWorkspace = { org: Org; projects: Project[] }

type Stored = { customerId: string }
type StoredWorkspace = Stored & { org: JsonValue; projects: JsonValue[] }
type StoredSchema = Stored & { projectId: string; schema: JsonValue }
type StoredDashboard = Stored & { projectId: string; fields: number; dashboard: JsonValue }

// Another build may have written it, so what this one can't read counts as nothing remembered.
const LENIENT = { ignoreUnknownFields: true }
const read = <S extends Stored, T>(key: string, customerId: string | undefined, parse: (stored: S) => T | null) => {
  try {
    const stored: S | null = JSON.parse(localStorage.getItem(key) ?? 'null')
    return customerId && stored?.customerId === customerId ? parse(stored) : null
  } catch {
    return null
  }
}

// Made inside the try: a value that can't be kept costs the next visit its head start, never this page.
const write = <S extends Stored>(key: string, make: () => S | null) => {
  try {
    const text = JSON.stringify(make())
    if (text !== 'null' && text.length <= MAX_LENGTH) {
      localStorage.setItem(key, text)
      return
    }
  } catch (err) {
    console.error('Failed to remember:', key, err)
  }
  localStorage.removeItem(key)
}

export const recallWorkspace = (customerId: string | undefined, orgId: string) =>
  read(WORKSPACE_KEY, customerId, (stored: StoredWorkspace) => {
    const org = fromJson(OrgSchema, stored.org, LENIENT)
    if (org.id !== orgId) return null
    return { org, projects: stored.projects.map(project => fromJson(ProjectSchema, project, LENIENT)) }
  })

// Not an org with no projects, which has no page to open on.
export const rememberWorkspace = (customerId: string, { org, projects }: RememberedWorkspace) =>
  write<StoredWorkspace>(WORKSPACE_KEY, () => {
    if (projects.length === 0) return null
    return {
      customerId,
      org: toJson(OrgSchema, org),
      projects: projects.map(project => toJson(ProjectSchema, project)),
    }
  })

export const recallSchema = (customerId: string | undefined, projectId: string) =>
  read(SCHEMA_KEY, customerId, (stored: StoredSchema) =>
    stored.projectId === projectId ? fromJson(GetFilterSchemaResponseSchema, stored.schema, LENIENT) : null,
  )

// Not one without events: the setup screen would show for a moment over the first of them.
export const rememberSchema = (customerId: string | undefined, projectId: string, schema: GetFilterSchemaResponse) =>
  write<StoredSchema>(SCHEMA_KEY, () => {
    if (!customerId || schema.events.length === 0) return null
    return { customerId, projectId, schema: toJson(GetFilterSchemaResponseSchema, schema) }
  })

// One number for the fields and enum values this build knows of a dashboard, however deep.
const dashboardFields = () => {
  const names = new Set<string>()
  const add = ({ typeName, fields }: DescMessage) => {
    for (const { name, message, enum: options } of fields) {
      const field = `${typeName}.${name}`
      if (names.has(field)) continue
      names.add(field)
      for (const option of options?.values ?? []) names.add(`${field}.${option.name}`)
      if (message) add(message)
    }
  }
  add(DashboardSchema)
  let hash = 0
  for (const char of [...names].join()) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0
  return hash
}

// Not one that a build with other fields wrote. An answer with the same update time doesn't replace it (`replacesCopy`),
// so what that build left out would stay left out, and a save would drop it from the dashboard.
export const recallDashboard = (customerId: string | undefined, projectId: string, id: string) =>
  read(DASHBOARD_KEY, customerId, (stored: StoredDashboard) => {
    if (stored.projectId !== projectId || stored.fields !== dashboardFields()) return null
    const dashboard = fromJson(DashboardSchema, stored.dashboard)
    return dashboard.id === id ? dashboard : null
  })

// Not one without tiles, which has nothing to draw.
export const rememberDashboard = (customerId: string | undefined, projectId: string, dashboard: Dashboard) =>
  write<StoredDashboard>(DASHBOARD_KEY, () => {
    if (!customerId || dashboard.tiles.length === 0) return null
    return { customerId, projectId, fields: dashboardFields(), dashboard: toJson(DashboardSchema, dashboard) }
  })

export const forgetDashboard = () => localStorage.removeItem(DASHBOARD_KEY)

export const forgetWorkspace = () => {
  localStorage.removeItem(WORKSPACE_KEY)
  localStorage.removeItem(SCHEMA_KEY)
  forgetDashboard()
}
