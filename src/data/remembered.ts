import { fromJson, type JsonValue, toJson } from '@bufbuild/protobuf'
import { type GetFilterSchemaResponse, GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { type Org, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { type Project, ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'

// What the last visit left open, so the next one draws before the server answers. Only a head start: the same calls
// still go out, and their answers replace it. Stamped with its customer, as lastProjectAtom is. Sign-out removes it.
const WORKSPACE_KEY = 'pug:workspace'
const SCHEMA_KEY = 'pug:overviewSchema'

// About a tenth of what the browser stores for all of Pug.
const MAX_LENGTH = 500_000

export type RememberedWorkspace = { org: Org; projects: Project[] }

type Stored = { customerId: string }
type StoredWorkspace = Stored & { org: JsonValue; projects: JsonValue[] }
type StoredSchema = Stored & { projectId: string; schema: JsonValue }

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

export const forgetWorkspace = () => {
  localStorage.removeItem(WORKSPACE_KEY)
  localStorage.removeItem(SCHEMA_KEY)
}
