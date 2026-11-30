import type { JsonObject } from '@bufbuild/protobuf'
import { structFirst, structGet } from './struct'

// The web and native SDKs name the same facts differently, and neither key is derivable from the
// other, so every surface that reads a device off an event goes through here rather than picking one
// vocabulary and silently blanking the other's visitors.

// $device is the name: web sends it (a UA-CH model, Chromium only), and ingest names the code an
// Android or iOS app sends as $deviceModel into it. $deviceModel covers what ingest leaves unnamed:
// Flutter's desktop events, and its mobile ones stored before ingest named devices.
// $deviceManufacturer is deliberately left out: Apple's names already identify it, so prefixing
// produced "Apple iPhone 15 Pro", and the overview's Devices panel ranks $device alone.
export const deviceModelOf = (auto: JsonObject | undefined) => structFirst(auto, ['$device', '$deviceModel'])

// Every SDK sends $platform because it isn't derivable from the UA header; it survives to the client
// because ingest promotes it to a column and the read path merges it back.
export const platformOf = (auto: JsonObject | undefined) => structGet(auto, '$platform')

// Server-derived, already www-stripped, and blanked on self-referral: don't fall back to parsing the
// raw `$referrer`, which would re-expose the referrers the backend deliberately counts as Direct.
export const referrerDomain = (auto: JsonObject | undefined) => structGet(auto, '$referrerDomain')?.trim() || undefined

// Ingest only writes $bot on tagged rows, so absence means human rather than unknown. Derived from
// UA + ASN, both fixed for a session, so one representative event answers for that whole session.
export const botOf = (auto: JsonObject | undefined) => structGet(auto, '$bot') === 'true'
