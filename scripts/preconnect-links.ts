// The preconnect tags a build's index.html carries. The API and the map host are the deployment's own settings and apply
// either way, marked crossorigin: what the app asks of them are CORS fetches, which won't reuse a plain preconnect. The
// API is first, so its connection opens while the app's code loads. pug.sh and docs.pug.sh make off-site links navigate
// faster on click, so they go with the rest of what Pug hosts, behind the air gap.

// A host:port with no scheme parses as a scheme of its own, whose origin is the string 'null'.
const webOrigin = (value: string | undefined) => {
  try {
    const url = new URL(value ?? '')
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null
  } catch {
    return null
  }
}

export const preconnectLinks = (env: Record<string, string | undefined>) => {
  const links: string[] = []
  const api = webOrigin(env.VITE_API_BASE_URL)
  if (api) links.push(`<link rel="preconnect" href="${api}" crossorigin />`)
  if ((env.VITE_AIR_GAP ?? '').trim() !== 'true') {
    links.push('<link rel="preconnect" href="https://pug.sh" />')
    links.push('<link rel="preconnect" href="https://docs.pug.sh" />')
  }
  const map = webOrigin(env.VITE_MAP_ASSETS_URL)
  if (map) links.push(`<link rel="preconnect" href="${map}" crossorigin />`)
  return links
}
