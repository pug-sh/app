// endorsely.js on pug.sh sets it with Domain=pug.sh, so app.pug.sh can read it.
const REFERRAL_COOKIE = 'endorsely_referral'
// The server's rule. A sign-in is checked against it before it is sent, so a cookie longer than the field's
// 64-character cap would fail the sign-in itself rather than just go unattributed.
const REFERRAL_SHAPE = /^[A-Za-z0-9_-]{1,64}$/

// The affiliate referral this browser arrived with, or undefined, so a request without one leaves the field unset.
export const affiliateReferral = (cookie = document.cookie) => {
  for (const pair of cookie.split(';')) {
    const at = pair.indexOf('=')
    if (at < 0 || pair.slice(0, at).trim() !== REFERRAL_COOKIE) continue
    const value = pair.slice(at + 1).trim()
    // Read as endorsely.js reads it: the first cookie of the name, with a stored 'null' as none.
    return REFERRAL_SHAPE.test(value) && value !== 'null' ? value : undefined
  }
  return undefined
}
