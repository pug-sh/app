import type { JsonObject } from '@bufbuild/protobuf'
import { structFirst } from '@/lib/struct'

// No backend contract defines these: a customer picks whichever key they send on identify() or on
// an event. Shared so a profile header and the live feed name the same person the same way. A
// camelCase key comes before its snake_case spelling, so it wins where both arrive.
const NAME_KEYS = ['name', '$name', 'fullName', 'full_name', 'displayName', 'display_name']
const EMAIL_KEYS = ['email', '$email']
const FIRST_NAME_KEYS = ['firstName', 'first_name', '$first_name']
const LAST_NAME_KEYS = ['lastName', 'last_name', '$last_name']

// Compose a name from separate first/last traits (e.g. first_name + last_name).
const composeName = (props: JsonObject | undefined) => {
  const joined = [structFirst(props, FIRST_NAME_KEYS), structFirst(props, LAST_NAME_KEYS)].filter(Boolean).join(' ')
  return joined || undefined
}

export const resolveTraitName = (props: JsonObject | undefined) => structFirst(props, NAME_KEYS) ?? composeName(props)

export const resolveTraitEmail = (props: JsonObject | undefined) => structFirst(props, EMAIL_KEYS)
