import { BinaryReader, WireType } from '@bufbuild/protobuf/wire'
import { Code, ConnectError } from '@connectrpc/connect'
import { type ExternalToast, toast } from 'sonner'
import { reportError } from '@/analytics/sentry'
import type { ErrorReason } from '@/api/genproto/common/errors/v1/errors_pb'
import { REFRESH_KEY, readStored } from '@/auth/jwt.atoms'
import { reasonMessage } from './error-reasons'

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

// A server that predates an insight type reads its name as unset, so it refuses the type. No server that knows the
// type refuses that field, since the request always names it.
export const refusesInsightType = (err: unknown) =>
  err instanceof ConnectError && err.code === Code.InvalidArgument && violatedFields(err).includes('spec.insight_type')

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

// Connect ends a slow request in the browser, and a proxy answers for a server that is down. Neither gives a reason.
const REASON_OF_CODE: Partial<Record<Code, keyof typeof ErrorReason>> = {
  [Code.DeadlineExceeded]: 'DEADLINE_EXCEEDED',
  [Code.Unavailable]: 'UNAVAILABLE',
}

// Unknown is how a dropped connection or a client-side proto check arrives, and Internal is the
// server's "internal error": neither says anything the caller's wording doesn't say better.
export const rpcErrorMessage = (err: unknown, fallback: string) => {
  if (!(err instanceof ConnectError) || err.code === Code.Unknown || err.code === Code.Internal) return fallback
  const message = reasonMessage(errorReason(err) ?? REASON_OF_CODE[err.code])
  if (message) return message
  // The server's proto check, which names proto fields and patterns, or a proxy's answer.
  if (!err.rawMessage || /^(validation error|HTTP \d)/.test(err.rawMessage)) return fallback
  return extractRPCErrorMessage(err)
}

export const toastRPCError = (err: unknown, fallback: string, ...options: [ExternalToast?]) => {
  console.error(fallback + ':', err)
  reportError(err)
  // The transport says when a session ends.
  if (err instanceof ConnectError && err.code === Code.Unauthenticated && !readStored(REFRESH_KEY)) return
  toast.error(rpcErrorMessage(err, fallback), ...options)
}
