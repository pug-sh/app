import { Code, ConnectError } from '@connectrpc/connect'
import { atom } from 'jotai'
import type { Grant } from '@/api/genproto/dashboard/mcpgrants/v1/mcpgrants_pb'
import { mcpGrantsRPCAtom } from '@/api/rpc'
import { customerIdAtom } from '@/auth/jwt.atoms'
import { errorReason } from '@/lib/rpc-error'

// enabled is null when the list couldn't be loaded. A backend without the service reads as off only
// same-origin: across origins its 404 fails the CORS preflight and arrives as Unknown.
type GrantsResult = { customerId: string; enabled: boolean | null; grants: Grant[] }

const resultAtom = atom<GrantsResult | null>(null)
// Bumped by every load and revoke, so a list asked for earlier can't land over a later list or revoke.
const generationAtom = atom(0)

// Paired with its customer, so another account signing in never sees the last one's connections.
export const grantsAtom = atom(get => {
  const result = get(resultAtom)
  return result && result.customerId === get(customerIdAtom) ? result : null
})

export const loadGrantsAtom = atom(null, async (get, set) => {
  const customerId = get(customerIdAtom)
  if (!customerId) return

  const generation = get(generationAtom) + 1
  set(generationAtom, generation)
  let result: GrantsResult = { customerId, enabled: null, grants: [] }
  try {
    const resp = await get(mcpGrantsRPCAtom).listGrants({})
    result = { customerId, enabled: resp.oauthEnabled, grants: resp.grants }
  } catch (err) {
    if (err instanceof ConnectError && err.code === Code.Unimplemented) result = { ...result, enabled: false }
    else console.error('ListGrants failed', err)
  }
  if (get(generationAtom) === generation) set(resultAtom, result)
})

// Throws what the server refused with, except a grant that is already gone.
export const revokeGrantAtom = atom(null, async (get, set, grantId: string) => {
  try {
    await get(mcpGrantsRPCAtom).revokeGrant({ grantId })
  } catch (err) {
    if (errorReason(err) !== 'MCP_GRANT_NOT_FOUND') throw err
  }
  set(generationAtom, n => n + 1)
  set(resultAtom, result => result && { ...result, grants: result.grants.filter(grant => grant.id !== grantId) })
})
