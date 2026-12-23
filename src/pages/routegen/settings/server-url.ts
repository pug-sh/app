export const SERVER_URL = import.meta.env.VITE_API_BASE_URL.replace(/\/+$/, '')

export const IS_PUG_CLOUD = SERVER_URL === 'https://api.pug.sh'
