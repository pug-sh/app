type LoadedScript = { async: boolean; src: string; onload: () => void; onerror: () => void }

/** Runs the loader snippet as a page does, up to the scripts that it asks for. */
export const runLoader = (code: string, page: { pug?: Record<string, unknown> } = {}) => {
  const loaded: LoadedScript[] = []
  const site = { createElement: () => ({}), head: { appendChild: (script: LoadedScript) => loaded.push(script) } }
  const inPage = `with (window) {${code.replace(/<\/?script>/g, '')}}`
  new Function('window', 'document', inPage)(page, site)
  return { loaded, queued: page.pug?._q, page }
}

/** What the single tag tells the browser and the SDK. */
export const attributesOf = (code: string) => {
  const page = document.createElement('div')
  page.innerHTML = code
  return Object.fromEntries([...page.children[0].attributes].map(({ name, value }) => [name, value]))
}
