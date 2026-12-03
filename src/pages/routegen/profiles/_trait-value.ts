import type { JsonObject, JsonValue } from '@bufbuild/protobuf'

// A trait's value as the sorted trait column shows it. A dotted name steps into nested objects, the way the
// server reads it when it sorts. An empty value is no value, which is how the server sorts it, so the cell
// shows none.
export const traitValueText = (properties: JsonObject | undefined, path: string) => {
  let value: JsonValue | undefined = properties
  for (const step of path.split('.')) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
    value = Object.hasOwn(value, step) ? value[step] : undefined
  }

  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}
