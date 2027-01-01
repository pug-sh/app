/**
 * The server, for whoever connects to it from somewhere else. The dashboard may have it at a path of its own, such as
 * /api, which leads nowhere on another site or in another program.
 */
export const SERVER_URL = new URL(import.meta.env.VITE_API_BASE_URL, window.location.origin).href.replace(/\/+$/, '')

export const IS_PUG_CLOUD = SERVER_URL === 'https://api.pug.sh'

/** Where the SDKs send events unless they are told otherwise. */
export const EVENTS_URL = IS_PUG_CLOUD ? 'https://api.pugs.dev' : SERVER_URL

/** The domain that the SDKs load from and send to unless they are told otherwise. */
export const USUAL_DOMAIN = IS_PUG_CLOUD ? 'pugs.dev' : SERVER_URL.replace(/^https?:\/\//, '')
