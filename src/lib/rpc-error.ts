import { BinaryReader, WireType } from '@bufbuild/protobuf/wire'
import { Code, ConnectError } from '@connectrpc/connect'
import { type ExternalToast, toast } from 'sonner'
import { reportError } from '@/analytics/sentry'
import { REFRESH_KEY, readStored } from '@/auth/jwt.atoms'

// The reason code in the server's google.rpc.ErrorInfo detail. That proto isn't generated here, so this
// reads field 1, the reason, off the wire.
export const errorReason = (err: unknown) => {
  if (!(err instanceof ConnectError)) return undefined
  for (const detail of err.details) {
    if (!('type' in detail) || detail.type !== 'google.rpc.ErrorInfo') continue
    try {
      const reader = new BinaryReader(detail.value)
      while (reader.pos < reader.len) {
        const [field, wireType] = reader.tag()
        if (field === 1 && wireType === WireType.LengthDelimited) return reader.string()
        reader.skip(wireType, field)
      }
    } catch (decodeError) {
      console.error('Unreadable ErrorInfo detail', decodeError)
    }
  }
  return undefined
}

// The fields the server's google.rpc.BadRequest detail names, read off the wire like the reason above: field 1 of
// each field violation (1).
export const violatedFields = (err: unknown) => {
  if (!(err instanceof ConnectError)) return []
  return err.details.flatMap(detail => {
    if (!('type' in detail) || detail.type !== 'google.rpc.BadRequest') return []
    try {
      const fields: string[] = []
      const reader = new BinaryReader(detail.value)
      while (reader.pos < reader.len) {
        const [field, wireType] = reader.tag()
        if (field !== 1 || wireType !== WireType.LengthDelimited) {
          reader.skip(wireType, field)
          continue
        }
        const violation = new BinaryReader(reader.bytes())
        while (violation.pos < violation.len) {
          const [inner, innerType] = violation.tag()
          if (inner === 1 && innerType === WireType.LengthDelimited) fields.push(violation.string())
          else violation.skip(innerType, inner)
        }
      }
      return fields
    } catch (decodeError) {
      console.error('Unreadable BadRequest detail', decodeError)
      return []
    }
  })
}

const extractRPCErrorMessage = (err: ConnectError) => {
  const raw = err.rawMessage || err.message

  try {
    const parsed = JSON.parse(raw) as { message?: unknown }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message
    }
  } catch {
    // Fall through to string cleanup.
  }

  return raw.replace(/^\[[^\]]+\]\s*/, '').trim() || err.message
}

// What to say for a reason whose own message is written for whoever calls the API.
const REASON_MESSAGES: Partial<Record<string, string>> = {
  ANNOTATION_CHANGED: 'This note changed since you opened it.',
  ANNOTATION_EMOJI_UNSUPPORTED: "pug can't draw that emoji yet. Pick another one.",
  ANNOTATION_NOT_FOUND: 'This note was deleted.',
  ANNOTATION_RANGE_INVALID: 'The end must be 1 minute to 400 days after the start.',
  DASHBOARD_NOT_FOUND: 'This dashboard was deleted.',
  DASHBOARD_TILE_LIMIT: 'A dashboard holds at most 100 tiles.',
}

// Unknown is how a dropped connection or a client-side proto check arrives, and Internal is the
// server's "internal error": neither says anything the caller's wording doesn't say better.
export const rpcErrorMessage = (err: unknown, fallback: string) => {
  if (!(err instanceof ConnectError) || err.code === Code.Unknown || err.code === Code.Internal) return fallback
  // The server's proto check, which names proto fields and patterns.
  if (err.rawMessage.startsWith('validation error')) return fallback
  return REASON_MESSAGES[errorReason(err) ?? ''] ?? extractRPCErrorMessage(err)
}

export const toastRPCError = (err: unknown, fallback: string, ...options: [ExternalToast?]) => {
  console.error(fallback + ':', err)
  reportError(err)
  // The transport says when a session ends.
  if (err instanceof ConnectError && err.code === Code.Unauthenticated && !readStored(REFRESH_KEY)) return
  toast.error(rpcErrorMessage(err, fallback), ...options)
}
