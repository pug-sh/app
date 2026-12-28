// oxlint-disable lingui/no-unlocalized-strings -- names their makers gave them

// Names their makers spell in ways a capital on the code can't guess, by the code an event sends.

export const PAYMENT_METHODS = new Map([
  ['paypal', 'PayPal'],
  ['apple_pay', 'Apple Pay'],
  ['google_pay', 'Google Pay'],
  ['upi', 'UPI'],
  ['sepa_debit', 'SEPA Direct Debit'],
  ['ach', 'ACH'],
  ['ach_debit', 'ACH'],
  ['ideal', 'iDEAL'],
])

export const STORES = new Map([
  ['app_store', 'App Store'],
  ['play_store', 'Google Play'],
  ['google_play', 'Google Play'],
  ['testflight', 'TestFlight'],
])

// How someone signed in or shared. GA4 and Firebase send a `method` on `login`, `sign_up` and `share`.
export const METHODS = new Map([
  ['google', 'Google'],
  ['github', 'GitHub'],
  ['apple', 'Apple'],
  ['microsoft', 'Microsoft'],
  ['facebook', 'Facebook'],
  ['twitter', 'Twitter'],
  ['x', 'X'],
  ['linkedin', 'LinkedIn'],
  ['whatsapp', 'WhatsApp'],
  ['sso', 'SSO'],
  ['saml', 'SAML'],
  ['oidc', 'OpenID Connect'],
])

export const INTEGRATIONS = new Map([
  ['github', 'GitHub'],
  ['hubspot', 'HubSpot'],
])
