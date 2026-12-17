import type { JsonValue } from '@bufbuild/protobuf'
import { BinaryWriter, WireType } from '@bufbuild/protobuf/wire'
import { Code, ConnectError } from '@connectrpc/connect'
import { errorFromJson } from '@connectrpc/connect/protocol-connect'

// A google.rpc.BadRequest detail, which isn't generated here: each field violation (1) names its field (1) and
// says why (2).
export const badRequest = (...fields: string[]) => {
  const writer = new BinaryWriter()
  for (const field of fields) {
    writer
      .tag(1, WireType.LengthDelimited)
      .fork()
      .tag(1, WireType.LengthDelimited)
      .string(field)
      .tag(2, WireType.LengthDelimited)
      .string('value is required')
      .join()
  }
  return writer.finish()
}

// A refusal whose BadRequest names `fields`.
export const refusedOn = (code: Code, ...fields: string[]) => {
  const err = new ConnectError('validation errors', code)
  err.details.push({ type: 'google.rpc.BadRequest', value: badRequest(...fields) })
  return err
}

// A refusal whose google.rpc.ErrorInfo gives `reason` (1).
export const refusedBecause = (reason: string, code = Code.InvalidArgument) => {
  const err = new ConnectError('refused', code)
  const value = new BinaryWriter().tag(1, WireType.LengthDelimited).string(reason).finish()
  err.details.push({ type: 'google.rpc.ErrorInfo', value })
  return err
}

// A 400's body as connect-web reads it: over the error the status alone gives.
export const errorFromBody = (body: unknown) =>
  errorFromJson(body as JsonValue, undefined, new ConnectError('HTTP 400', Code.InvalidArgument))
