// The address a sign-in link was last asked for in this browser, so that the link's page knows it again.
const REQUESTED_LINK_KEY = 'pug:requested-link'

// As long as the server lets a sign-in link work.
const LIFETIME_MS = 15 * 60_000

export const isSameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export const forgetRequestedLink = () => {
  try {
    localStorage.removeItem(REQUESTED_LINK_KEY)
  } catch (err) {
    console.error('Failed to forget the requested link:', err)
  }
}

export const rememberRequestedLink = (email: string) => {
  try {
    localStorage.setItem(REQUESTED_LINK_KEY, JSON.stringify({ email, at: Date.now() }))
  } catch (err) {
    // The page asks then, as it does in another browser.
    console.error('Failed to remember the requested link:', err)
  }
}

const readRequestedLink = () => {
  try {
    const stored: { email?: unknown; at?: unknown } | null = JSON.parse(
      localStorage.getItem(REQUESTED_LINK_KEY) ?? 'null',
    )
    const age = Date.now() - Number(stored?.at)
    if (typeof stored?.email === 'string' && age >= 0 && age < LIFETIME_MS) return stored.email
  } catch (err) {
    console.error('Failed to read the requested link:', err)
  }
  return null
}

export const isRequestedLink = (email: string) => {
  const requested = readRequestedLink()
  return requested !== null && isSameAddress(requested, email)
}

// A link may never be opened in the browser that asked for it, so the next visit clears its address away.
if (readRequestedLink() === null) forgetRequestedLink()
