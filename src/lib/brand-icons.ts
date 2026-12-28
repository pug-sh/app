import { t } from '@lingui/core/macro'
import type { BrandIconName } from '@/lib/brand-icon-assets'
import { isMobileOS } from '@/lib/format'

export type { BrandIconName }

const matchToken = (value: string | undefined, tokens: string[]) => {
  const normalized = value?.toLowerCase().trim() ?? ''
  if (!normalized) return false
  return tokens.some(token => normalized.includes(token))
}

// Whole-word, because bare 'ios' as a substring also matches KaiOS, a Firefox-OS descendant with
// no Apple lineage, which was drawing the Apple glyph. The token lists in this function stay
// unanchored: they also run against $device model strings, where a trailing \b rejects "iPhone15,3".
const APPLE_MOBILE_OS = /\bios\b/

const resolveAppleIcon = (os?: string) => {
  if (matchToken(os, ['tvos'])) return 'tvos'
  if (APPLE_MOBILE_OS.test(os?.toLowerCase() ?? '') || matchToken(os, ['ipad', 'iphone', 'ipados'])) return 'ios'
  if (matchToken(os, ['mac', 'darwin', 'macos'])) return 'macos'
  return null
}

export const resolveBrowserIcon = (browser?: string) => {
  if (!browser?.trim()) return null
  const name = browser.toLowerCase().trim()

  // $browser is normally a family name ("Google Chrome", "Brave"), so each Chromium derivative needs
  // its own line; unlisted, it falls through to null, not to Chrome. Order is load-bearing: a raw UA
  // reaching us unnormalized carries the derivative's own token *alongside* Chrome's and Safari's, so
  // every named brand has to sit above that generic pair or its 'edg/'/'opr/'/'ucweb'/'fxios'/
  // 'samsungbrowser' token is unreachable. chrome above safari is the same rule: every Chromium UA
  // ends in "Safari".
  if (matchToken(browser, ['instagram'])) return 'instagram'
  // Above Facebook, whose name and FBAN/FB_IAB tags it shares. Never a bare 'messenger': every WeChat
  // UA carries "MicroMessenger".
  if (matchToken(browser, ['facebook messenger', 'fban/messenger', 'fb_iab/messenger'])) return 'messenger'
  // The family name, whole: Meta's crawlers carry the word too ("FacebookBot", a facebook.com URL).
  if (/^facebook\b/.test(name) || matchToken(browser, ['fban', 'fb_iab'])) return 'facebook'
  // Edge's and Opera's UA tokens keep their slash, and Edge's family is matched from the start: a raw
  // UA names the handset and build too ("motorola edge 40", Android 8's "OPR6.170623.012").
  if (/^(?:microsoft )?edge\b/.test(name) || matchToken(browser, ['edg/', 'edga/', 'edgios/', 'edge/'])) return 'edge'
  if (matchToken(browser, ['brave'])) return 'brave'
  if (matchToken(browser, ['vivaldi'])) return 'vivaldi'
  if (matchToken(browser, ['duckduckgo'])) return 'duckduckgo'
  if (matchToken(browser, ['opera', 'opr/'])) return 'opera'
  // Never a bare 'uc': two letters would match far too much, DuckDuckGo included.
  if (matchToken(browser, ['uc browser', 'ucbrowser', 'ucweb'])) return 'uc'
  // Never a bare 'samsung' either: a Chrome UA names the handset in the same string
  // ("SAMSUNG SM-S918B"), so above the chrome branch that would draw Samsung Internet for Chrome.
  if (matchToken(browser, ['samsung internet', 'samsung browser', 'samsungbrowser'])) return 'samsung-internet'
  if (matchToken(browser, ['yandex'])) return 'yandex'
  if (matchToken(browser, ['coc coc', 'coccoc'])) return 'coccoc'
  if (matchToken(browser, ['firefox', 'fxios'])) return 'firefox'
  if (matchToken(browser, ['chromium'])) return 'chromium'
  if (matchToken(browser, ['chrome', 'crios'])) return 'chrome'
  if (matchToken(browser, ['safari'])) return 'safari'
  // The legacy stock browser, which ua-parser reports as plain "Android". Last of all: a
  // Chrome-on-Android UA names the platform in the same string.
  if (matchToken(browser, ['android'])) return 'android'

  return null
}

export const resolveOsIcon = (os?: string) => {
  if (!os?.trim()) return null

  const apple = resolveAppleIcon(os)
  if (apple) return apple

  if (matchToken(os, ['chromium os'])) return 'chromium'
  // Matched on the full name, never a bare 'chrome': that would also swallow the Chromecast
  // families. ChromeOS has no square mark of its own, so reusing Chrome's is deliberate.
  if (matchToken(os, ['chrome os', 'chromeos'])) return 'chrome'
  if (matchToken(os, ['windows', 'win32'])) return 'windows'
  if (matchToken(os, ['android'])) return 'android'
  // Every distro resolves to Tux. The backend already collapses these families to "Linux", so the
  // tokens only arrive from an SDK sending $os raw, and a per-distro mark isn't worth the
  // copyleft and trademark terms on the Debian, Ubuntu and Fedora logos (.claude/rules/icons.md).
  if (matchToken(os, ['linux', 'ubuntu', 'debian', 'fedora'])) return 'linux'

  return null
}

export const resolveDeviceIcon = (device?: string, os?: string) => {
  const normalizedDevice = device?.toLowerCase().trim() ?? ''
  const mobile =
    normalizedDevice.includes('mobile') ||
    normalizedDevice.includes('phone') ||
    normalizedDevice.includes('tablet') ||
    normalizedDevice.includes('ipad') ||
    isMobileOS(os)

  if (mobile) {
    // The device token can name an Apple family when the OS string is absent or generic.
    const apple = resolveAppleIcon(os) ?? resolveAppleIcon(device)
    if (apple) return apple
    // A named OS decides on its own. Guessing Android for any non-Apple mobile is what drew the
    // Android glyph for KaiOS, whose 'ios' substring makes isMobileOS true. Nokia, which builds
    // both Android and KaiOS handsets, would have the model agree with the wrong answer.
    if (os?.trim()) return resolveOsIcon(os)
    return resolveDeviceModelIcon(device)
  }

  return resolveOsIcon(os)
}

// Brand glyph for a $device *model* string on its own: what a device breakdown ranks, with no OS
// column for resolveDeviceIcon to lean on. Biased toward a miss: an icon we don't draw costs
// nothing, a wrong one misreports the device.
const APPLE_MOBILE_MODELS = ['iphone', 'ipod', 'ipad']
// Whole-word rather than the substring match the token lists use: bare "mac" is short enough to sit
// inside unrelated model strings ("Machine"), and $device is arbitrary UA text, so a bogus model
// would otherwise earn a confidently wrong glyph. Space-separated variants ("Mac mini", "Mac Pro")
// are covered by the bare `mac` alternative.
const APPLE_DESKTOP_MODEL = /\b(?:macbook|macintosh|imac|mac)\b/
// Whole-word for the same reason as APPLE_DESKTOP_MODEL: these run against arbitrary UA text, where a
// substring hit earns a confidently wrong glyph ("vivo" sits inside "VivoBook", an Asus *laptop*).
// `moto` can't reach "Motorola" under \b, so both are listed. Asus and Lenovo are deliberately absent:
// both ship Windows laptops under the brand that names their Android phones, so a model string alone
// can't tell the two apart, and Asus phones are already covered by `zenfone`.
const ANDROID_BRAND_MODEL =
  /\b(?:pixel|nexus|samsung|galaxy|oneplus|xiaomi|redmi|poco|huawei|honor|oppo|vivo|realme|motorola|moto|nokia|xperia|zenfone)\b/

export const resolveDeviceModelIcon = (device?: string) => {
  if (matchToken(device, APPLE_MOBILE_MODELS)) return 'ios'
  if (APPLE_DESKTOP_MODEL.test(device?.toLowerCase() ?? '')) return 'macos'
  if (ANDROID_BRAND_MODEL.test(device?.toLowerCase() ?? '')) return 'android'
  return null
}

// `satisfies` pins every resolver to a name the asset map knows, in the module that owns the
// invariant, without widening away the narrow literal unions the call sites rely on.
export const BRAND_ICON_RESOLVERS = {
  browser: resolveBrowserIcon,
  os: resolveOsIcon,
  device: resolveDeviceModelIcon,
} satisfies Record<string, (value?: string) => BrandIconName | null>

export type BrandValueKind = keyof typeof BRAND_ICON_RESOLVERS

// Empty without a name, never a bare version: a native row's $browser is suppressed but the HTTP
// client's $browserVersion survives, and joining that alone rendered "3" under the unknown glyph.
export const formatBrowserLabel = (browser?: string, browserVersion?: string) =>
  browser?.trim() ? [browser, browserVersion].filter(Boolean).join(' ') : ''

// The native SDKs report Dart's `Platform.operatingSystem`, which is lowercase, while the web SDK and
// the backend's UA parse both send the canonical casing, so an app row read "android 14" next to a
// browser row's "macOS 15". Exact-match only, so an already-canonical name passes through untouched.
/* oxlint-disable lingui/no-unlocalized-strings -- product names */
const OS_DISPLAY_NAMES: Record<string, string> = {
  android: 'Android',
  fuchsia: 'Fuchsia',
  ios: 'iOS',
  linux: 'Linux',
  macos: 'macOS',
  tvos: 'tvOS',
  windows: 'Windows',
}
/* oxlint-enable lingui/no-unlocalized-strings */

export const formatOsName = (os?: string) => {
  const name = os?.trim()
  if (!name) return name
  // hasOwn, not a bare index: $os is whatever the SDK sent, so "toString" would otherwise reach
  // Object.prototype and render the function source next to the version.
  return Object.hasOwn(OS_DISPLAY_NAMES, name) ? OS_DISPLAY_NAMES[name] : name
}

// $platform is the SDK's own target, not a parsed UA: 'web' for the browser SDK, otherwise the native
// OS. Absent (an older event, or a surface that doesn't carry it) is treated as web, so nothing
// that reads correctly today changes.
const isNativePlatform = (platform?: string) => {
  const name = platform?.trim().toLowerCase()
  return !!name && name !== 'web'
}

// On a native app the User-Agent belongs to the HTTP client ("Dart/3.x (dart:io)"), so $browser is
// noise, the same reason the overview's app Devices panel drops it. Suppressed rather than shown
// unrecognised, which drew the neutral globe and claimed a browser the row doesn't have.
export const browserForPlatform = (browser?: string, platform?: string) =>
  isNativePlatform(platform) ? undefined : browser

// Flutter's desktop targets send Dart's Platform.operatingSystemVersion, which Dart calls free-form
// but builds the same way per OS, naming the OS again and adding a build:
//   Linux    `Linux 6.8.0-45-generic #45-Ubuntu SMP PREEMPT_DYNAMIC Fri Aug 30 12:02:04 UTC 2024`
//            (uname's name, release and build)
//   macOS    `Version 14.5 (Build 23F79)`
//   Windows  `"Windows 10 Pro" 10.0 (Build 22631)`
// Each is read down to the release the other SDKs send. Keyed on the OS as well as the shape:
// Android runs a Linux kernel, and its kernel's release is not Android's.
const dartRelease = (osName: string | undefined, version: string) => {
  if (osName === 'Linux') return version.match(/^Linux (\S+) #/)?.[1]
  if (osName === 'macOS') return version.match(/^Version (\S+) \(Build \S+\)$/)?.[1]
  if (osName === 'Windows') {
    const windows = version.match(/^"[^"]*" (\d+\.\d+) \(Build (\d+)\)$/)
    return windows ? `${windows[1]}.${windows[2]}` : undefined
  }
  return undefined
}

export const formatOsVersion = (os?: string, osVersion?: string) => {
  if (!osVersion) return osVersion
  return dartRelease(formatOsName(os), osVersion) ?? osVersion
}

export const formatOsLabel = (os?: string, osVersion?: string) =>
  [formatOsName(os), formatOsVersion(os, osVersion)].filter(Boolean).join(' ')

export const formatPlatformPrimary = (browser?: string, os?: string) =>
  [browser, formatOsName(os)].filter(Boolean).join(' · ')

export const formatDeviceLabel = (device?: string, os?: string) => {
  if (device?.trim()) return device.trim()
  if (!os) return ''
  return isMobileDevice(device, os) ? t`Mobile` : t`Desktop`
}

export const isMobileDevice = (device?: string, os?: string) => {
  const normalizedDevice = device?.toLowerCase().trim() ?? ''
  if (normalizedDevice.includes('desktop')) return false
  if (
    normalizedDevice.includes('mobile') ||
    normalizedDevice.includes('phone') ||
    normalizedDevice.includes('tablet') ||
    normalizedDevice.includes('ipad')
  ) {
    return true
  }
  return isMobileOS(os)
}
