import type { JsonObject } from '@bufbuild/protobuf'
import { AVATAR_KEYS } from '@/lib/avatar-traits'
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

const ONE_PERSONS = new Set([...NAME_KEYS, ...FIRST_NAME_KEYS, ...LAST_NAME_KEYS, ...EMAIL_KEYS, ...AVATAR_KEYS])
// The last words of a key that says it holds an address, a phone number or an ID.
const SAYS_SO = /(email( address)?|(phone|mobile|whatsapp)( ?(number|no))?|\b(u?id|uuid|guid))$/

/** Whether a property's value belongs to one person, going by its key: a name, a contact, a picture or an ID. */
export const namesOnePerson = (key: string) => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[^a-zA-Z0-9]+/g, ' ')
  return ONE_PERSONS.has(key) || SAYS_SO.test(words.toLowerCase())
}
