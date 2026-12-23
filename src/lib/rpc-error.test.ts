import { BinaryWriter, WireType } from '@bufbuild/protobuf/wire'
import { Code, ConnectError } from '@connectrpc/connect'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import { REFRESH_KEY } from '@/auth/jwt.atoms'
import { badRequest, refusedBecause } from '@/test/rpc-errors'
import { errorReason, rpcErrorMessage, toastRPCError, violatedFields } from './rpc-error'

describe('rpcErrorMessage', () => {
  it("shows the server's reason", () => {
    const err = new ConnectError('an org can add at most 10 domains', Code.FailedPrecondition)

    expect(rpcErrorMessage(err, 'Failed to add domain')).toBe('an org can add at most 10 domains')
  })

  it.each([
    ['a dropped connection', new ConnectError('Failed to fetch', Code.Unknown)],
    ['a server fault', new ConnectError('internal error', Code.Internal)],
    [
      "the server's proto check",
      new ConnectError('validation error: property_filters[0].property: does not match regex', Code.InvalidArgument),
    ],
  ])("uses the caller's words for %s", (_, err) => {
    expect(rpcErrorMessage(err, 'Failed to add domain')).toBe('Failed to add domain')
  })

  it.each([
    ['ANNOTATION_CHANGED', 'This note changed since you opened it.'],
    ['ANNOTATION_EMOJI_UNSUPPORTED', "pug can't draw that emoji yet. Pick another one."],
    ['ANNOTATION_NOT_FOUND', 'This note was deleted.'],
    ['ANNOTATION_RANGE_INVALID', 'The end must be 1 minute to 400 days after the start.'],
  ])('has words of its own for %s', (reason, message) => {
    expect(rpcErrorMessage(refusedBecause(reason), "Couldn't save the note.")).toBe(message)
  })
})

describe('toastRPCError', () => {
  // The server refuses a project the account can't see with the code of an expired session.
  it('shows a refusal that leaves the session standing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = vi.spyOn(toast, 'error').mockImplementation(() => '')
    localStorage.setItem(REFRESH_KEY, JSON.stringify('refresh-token'))

    toastRPCError(new ConnectError('no access to this project', Code.Unauthenticated), 'Failed to load profiles')

    expect(error).toHaveBeenCalledWith('no access to this project')
  })
})

const refused = (type: string, value: Uint8Array) => {
  const err = new ConnectError('refused', Code.InvalidArgument)
  err.details.push({ type, value })
  return err
}

describe('errorReason', () => {
  it('reads the reason wherever it sits in the ErrorInfo', () => {
    const value = new BinaryWriter()
      .tag(2, WireType.LengthDelimited)
      .string('pug.sh')
      .tag(3, WireType.LengthDelimited)
      .fork()
      .tag(1, WireType.LengthDelimited)
      .string('resource')
      .tag(2, WireType.LengthDelimited)
      .string('project')
      .join()
      .tag(1, WireType.LengthDelimited)
      .string('MCP_CLIENT_INVALID')
      .finish()

    expect(errorReason(refused('google.rpc.ErrorInfo', value))).toBe('MCP_CLIENT_INVALID')
  })

  it('reads only an ErrorInfo, and only off a ConnectError', () => {
    const value = new BinaryWriter().tag(1, WireType.LengthDelimited).string('invalid_request').finish()

    expect(errorReason(refused('dashboard.mcpgrants.v1.AuthorizationError', value))).toBeUndefined()
    expect(errorReason(new Error('MCP_CLIENT_INVALID'))).toBeUndefined()
  })

  it('reads nothing from an ErrorInfo it cannot decode', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const truncated = new Uint8Array([0x0a, 0x10, 0x41])

    expect(errorReason(refused('google.rpc.ErrorInfo', truncated))).toBeUndefined()
  })
})

describe('violatedFields', () => {
  it('lists the fields a BadRequest names, in order', () => {
    expect(violatedFields(refused('google.rpc.BadRequest', badRequest('spec', 'spec.insight_type')))).toEqual([
      'spec',
      'spec.insight_type',
    ])
  })

  it('reads only a BadRequest, and only off a ConnectError', () => {
    expect(violatedFields(refused('google.rpc.ErrorInfo', badRequest('spec')))).toEqual([])
    expect(violatedFields(new Error('spec.insight_type'))).toEqual([])
  })

  it('reads nothing from a BadRequest it cannot decode', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const truncated = new Uint8Array([0x0a, 0x10, 0x41])

    expect(violatedFields(refused('google.rpc.BadRequest', truncated))).toEqual([])
  })
})
