import type { JsonValue } from '@bufbuild/protobuf'
import { fromJson, toJson } from '@bufbuild/protobuf'
import { atomWithStorage } from 'jotai/utils'
import { atomFamily } from 'jotai-family'
import { reportError } from '@/analytics/sentry'
import { type Dashboard, DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'

export type StoredDraft = {
  draft: Dashboard
  viewSnapshot: Dashboard
  startedAt: number
}

type SerializedDraft = {
  draft: JsonValue
  viewSnapshot: JsonValue
  startedAt: number
}

// Proto messages serialize via toJson/fromJson so bigint timestamp fields survive
// a localStorage round-trip (JSON.stringify would throw on bigint).
// Enums as numbers: an older build in another tab reads a number it doesn't know, but drops the whole draft over a
// name it doesn't.
const WRITE = { enumAsInteger: true }

const serialize = (value: StoredDraft): string => {
  const payload: SerializedDraft = {
    draft: toJson(DashboardSchema, value.draft, WRITE),
    viewSnapshot: toJson(DashboardSchema, value.viewSnapshot, WRITE),
    startedAt: value.startedAt,
  }
  return JSON.stringify(payload)
}

// A draft written by a newer build can hold a field or enum value this one doesn't know; it reads without them.
const READ = { ignoreUnknownFields: true }

const deserialize = (raw: string): StoredDraft => {
  const parsed = JSON.parse(raw) as SerializedDraft
  return {
    draft: fromJson(DashboardSchema, parsed.draft, READ),
    viewSnapshot: fromJson(DashboardSchema, parsed.viewSnapshot, READ),
    startedAt: parsed.startedAt,
  }
}

const protoStorage = {
  getItem: (key: string, initialValue: StoredDraft | null): StoredDraft | null => {
    const raw = localStorage.getItem(key)
    if (raw === null || raw === 'null') return initialValue
    try {
      return deserialize(raw)
    } catch (err) {
      // A draft that can't be read can't be recovered: drop it so it stops failing on every mount.
      reportError(err)
      localStorage.removeItem(key)
      return initialValue
    }
  },
  setItem: (key: string, value: StoredDraft | null) => {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, serialize(value))
  },
  removeItem: (key: string) => {
    localStorage.removeItem(key)
  },
  subscribe: (key: string, callback: (value: StoredDraft | null) => void, initialValue: StoredDraft | null) => {
    const handler = (event: StorageEvent) => {
      if (event.key !== key) return
      const raw = event.newValue
      if (raw === null || raw === 'null') {
        callback(initialValue)
        return
      }
      try {
        callback(deserialize(raw))
      } catch (err) {
        console.error('Failed to deserialize dashboard draft event:', key, err)
      }
    }
    window.addEventListener('storage', handler)
    return () => {
      window.removeEventListener('storage', handler)
    }
  },
}

const draftKey = (dashboardId: string) => `pug:dashboard-draft:${dashboardId}`

export const draftAtomFamily = atomFamily((dashboardId: string) =>
  atomWithStorage<StoredDraft | null>(draftKey(dashboardId), null, protoStorage),
)

// What storage holds now: the atom reads it only once mounted, a render after the editor first looks.
export const readStoredDraft = (dashboardId: string) => protoStorage.getItem(draftKey(dashboardId), null)

// Imperative escape hatch for non-React callers that need to clear a draft key
// without reading the atom (avoids triggering React renders).
export const clearDraftKey = (dashboardId: string) => {
  localStorage.removeItem(draftKey(dashboardId))
}
