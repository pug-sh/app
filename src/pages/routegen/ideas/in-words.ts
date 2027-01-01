import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

// What people do in each of Pug's standard events, as somebody who runs a shop would call it. A name and never a part of
// a sentence: it stands large on the Ideas page, in its narrow lists, and on the button of a new idea that picks it. It
// reads like a button's label. What happens to people is what they have or get, as with a payment. In the order of
// lib/standard-events.ts.
export const IN_WORDS: Record<string, MessageDescriptor> = {
  // Commerce
  wishlist_added: msg`Save something to the wishlist`,

  // Signing in
  signup: msg`Create an account`,

  // Billing
  payment_failed: msg`Have a payment declined`,
}
