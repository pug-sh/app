import { BinaryWriter, WireType } from '@bufbuild/protobuf/wire'
import { Code, ConnectError } from '@connectrpc/connect'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import { REFRESH_KEY } from '@/auth/jwt.atoms'
import refusal from '@/pages/routegen/overview/__fixtures__/session-stats-unknown-type.json'
import { badRequest, errorFromBody, refusedBecause, refusedOn } from '@/test/rpc-errors'
import { speakTestLanguage, wide } from '@/test/test-language'
import { errorReason, refusesInsightType, rpcErrorMessage, toastRPCError, violatedFields } from './rpc-error'

const SLOW = 'The server took too long to answer. Try again in a moment.'
const DOWN = "The server isn't available right now. Try again in a few minutes."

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
    ['a timeout, which Connect words itself', new ConnectError('the operation timed out', Code.DeadlineExceeded), SLOW],
    ["the server's own timeout", refusedBecause('DEADLINE_EXCEEDED', Code.DeadlineExceeded), SLOW],
    ["a proxy's 503", new ConnectError('HTTP 503', Code.Unavailable), DOWN],
    ['a server that is down', refusedBecause('UNAVAILABLE', Code.Unavailable), DOWN],
    ["a proxy's 403", new ConnectError('HTTP 403', Code.PermissionDenied), 'Failed to add domain'],
    ['a refusal that says nothing', new ConnectError('', Code.FailedPrecondition), 'Failed to add domain'],
  ])('has words for %s', (_, err, message) => {
    expect(rpcErrorMessage(err, 'Failed to add domain')).toBe(message)
  })

  it.each([
    ['ANNOTATION_CHANGED', 'This note changed since you opened it.'],
    ['ANNOTATION_EMOJI_UNSUPPORTED', "Pug can't draw that emoji yet. Pick another one."],
    ['ANNOTATION_NOT_FOUND', 'This note was deleted.'],
    ['ANNOTATION_RANGE_INVALID', 'The end must be 1 minute to 400 days after the start.'],
    ['CANNOT_DEMOTE_LAST_ADMIN', "You can't demote the last admin."],
    // The server's own words for these speak to an assistant: "Call list_goals for the current ones."
    ['GOAL_CHANGED', 'This goal changed since you opened it.'],
    ['GOAL_LIMIT_REACHED', 'A project can have at most 3 goals.'],
    ['GOAL_NAME_TAKEN', 'A goal with this name already exists.'],
    ['GOAL_NOT_FOUND', 'This goal was removed.'],
  ])('has words of its own for %s', (reason, message) => {
    expect(rpcErrorMessage(refusedBecause(reason), "Couldn't save the note.")).toBe(message)
  })

  it("says a reason in the app's language", () => {
    speakTestLanguage()

    expect(rpcErrorMessage(refusedBecause('ANNOTATION_NOT_FOUND'), "Couldn't save the note.")).toBe(
      wide('This note was deleted.'),
    )
  })

  it.each([
    ['names something only the server knows', 'SSO_CONNECTION_IN_USE'],
    ['names the domain that failed', 'DOMAIN_VERIFICATION_FAILED'],
    ["says what is wrong with a goal's event", 'GOAL_EVENT_INVALID'],
    ["this build doesn't know", 'ADDED_TOMORROW'],
  ])("shows the server's words for a reason that %s", (_, reason) => {
    expect(rpcErrorMessage(refusedBecause(reason), 'Failed to remove domain')).toBe('refused')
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

describe('refusesInsightType', () => {
  // Captured from a server that predates SESSION_STATS: it reads the type's name as unset, so it refuses the type.
  it("reads an older server's refusal of the type", () => {
    expect(refusesInsightType(errorFromBody(refusal))).toBe(true)
  })

  it('leaves a refusal of anything else in the request alone', () => {
    expect(refusesInsightType(refusedOn(Code.InvalidArgument, 'comparison_time_range'))).toBe(false)
  })

  it('reads only an InvalidArgument', () => {
    expect(refusesInsightType(refusedOn(Code.FailedPrecondition, 'spec.insight_type'))).toBe(false)
  })

  it('leaves a refusal that names no field, an outage and a stray error alone', () => {
    expect(refusesInsightType(new ConnectError('spec.insight_type: value is required', Code.Unknown))).toBe(false)
    expect(refusesInsightType(new ConnectError('HTTP 503', Code.Unavailable))).toBe(false)
    expect(refusesInsightType(new Error('spec.insight_type'))).toBe(false)
  })
})
