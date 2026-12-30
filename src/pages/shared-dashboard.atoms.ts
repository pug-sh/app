import { timestampMs } from '@bufbuild/protobuf/wkt'
import { atom } from 'jotai'
import { sharedDashboardsRPCAtom } from '@/api/rpc'
import { storedPrefsAtom } from '@/data/stored-prefs'

type ViewerToken = { token: string; until: number }

const isViewerToken = (value: unknown): value is ViewerToken => {
  const { token, until } = (value ?? {}) as Partial<ViewerToken>
  return typeof token === 'string' && typeof until === 'number'
}

const readViewerTokens = (stored: unknown): Record<string, ViewerToken | undefined> =>
  Object.fromEntries(Object.entries(stored ?? {}).filter(([, value]) => isViewerToken(value)))

// What the right password gave, by the link it opens. Only the server can say that one has ended: this browser's clock
// may be wrong.
export const viewerTokensAtom = storedPrefsAtom('pug:viewerTokens', readViewerTokens)

export const unlockSharedAtom = atom(
  null,
  async (get, set, { shareId, password }: { shareId: string; password: string }) => {
    const { viewerToken, expireTime } = await get(sharedDashboardsRPCAtom).unlock({ shareId, password })
    const ended = Object.entries(get(viewerTokensAtom))
      .filter(([, kept]) => kept && kept.until < Date.now())
      .map(([id]) => [id, undefined])
    set(viewerTokensAtom, {
      ...Object.fromEntries(ended),
      [shareId]: { token: viewerToken, until: expireTime ? timestampMs(expireTime) : 0 },
    })
  },
)
