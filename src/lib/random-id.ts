/** An ID that nothing else has. A page without HTTPS, as a self-hosted Pug's can be, has no `crypto.randomUUID`. */
export const randomId = () =>
  crypto.randomUUID?.() ?? `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
