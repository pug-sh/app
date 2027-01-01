// oxlint-disable lingui/no-unlocalized-strings -- code to paste, and names their makers gave them

// Per-platform onboarding shown on the Overview setup screen while a project has no events yet.
//
// Snippets are verified against the published SDKs: @pug-sh/browser (init(projectId, { apiKey })),
// @pug-sh/react-native (init(projectId, { apiKey })), pug_flutter (Pug.init(projectId,
// PugOptions(apiKey))), sh.pug:android (Pug.init(context,
// projectId, Options(apiKey))), github.com/pug-sh/sdk-ios (Pug.initialize(projectId:options:
// Pug.Options(apiKey:))), @pug-sh/node (new Pug({ apiKey })), the pug-sh gem
// (Pug::Client.new(api_key:)), and github.com/pug-sh/sdk-go (pug.New(pug.Options{APIKey})). Client
// SDKs (web, script, Android, iOS, React Native, Flutter) take the project ID at init: it namespaces the stored
// identity/session/consent and stamps every event, so it's required, not cosmetic. The server SDKs
// (Node, Ruby, Go) omit it: the secret private key is project-scoped, and track() takes the
// distinctId first since a server has no ambient user.
//
// Only the web snippet seeds `trackingConsent: 'granted'`: the browser SDK alone defaults to
// 'cookieless', under which identify() silently no-ops. React Native, Flutter, Android and iOS default
// to granted.
//
// The `script` platform is the same @pug-sh/browser SDK loaded from the CDN with no bundler: the
// loader snippet (stubs the API, queues early calls, then pug.init) and the one-tag install
// (declarative data-* attributes, for pages under a strict CSP that forbids inline script). Both
// derive from the README's "Script tag (CDN)" section. The loader snippet is verbatim: only the
// project ID and public key are interpolated. Re-sync the method list on any SDK release that
// adds a public method: one missing from the stub isn't queued, it's a TypeError on a page that
// calls it before the bundle lands. The one-tag install is that snippet minus its data-options
// attribute: the README seeds trackingConsent to demo a consent-first setup, but this quickstart
// omits it so consent stays at the SDK default ('cookieless'), under which events still flow
// (the setup screen polls until they do), so keep data-options dropped when syncing from the
// README. Docs links go to each SDK's own page (docs.pug.sh/sdks/<id>/); the CDN install is
// documented on the web one.

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { LanguageName } from 'sugar-high'
import { i18n } from '@/lib/language'

const DOCS_BASE = 'https://docs.pug.sh/sdks'

// The CDN serves one immutable, self-contained bundle per SDK release at a version-in-path, @-free
// URL (a `pkg@version` substring trips Cloudflare Email Address Obfuscation and breaks the load;
// see sdk-web/RELEASING.md). Renovate bumps it on every @pug-sh/browser release, matching this line
// verbatim (renovate.json), so the Script tab serves the current SDK: a stale pin still resolves
// (paths are immutable) but serves an old bundle, and the Web tab's unpinned `npm install` drifts
// ahead of it. Pre-1.0 pins the exact version; at 1.0 this becomes a rolling `v1` alias.
export const PUG_CDN_VERSION = 'v0.1.17'
export const PUG_CDN_URL = `https://cdn.pugs.dev/${PUG_CDN_VERSION}/pug.min.js`

// Gradle can't add a dependency without naming a version, unlike npm/pub/bundle, so this is pinned;
// Renovate bumps it on every sh.pug:android release, matching this line verbatim (renovate.json).
const PUG_ANDROID_VERSION = '0.5.1'

// The `script` platform's two snippets, which a site with a proxy of its own gets too (settings/project/proxy-snippets.ts).
// `load` fetches the bundle, in the scope of the function around it.
export const loaderSnippet = (load: string, init: string) => `<script>
  !(function (w, d) {
    if (w.pug) { if (!w.pug._q) console.warn('[Pug SDK] window.pug already defined by another script; not loaded.'); return; }
    var q = [];
    var pug = (w.pug = { _q: q, _v: 1 });
    var methods = ('init track identify reset destroy setAutoCapture setTrackingConsent optInTracking ' +
      'optOutTracking isTrackingEnabled getTrackingConsent isConsentPending rotate ready').split(' ');
    methods.forEach(function (m) {
      pug[m] = function () { if (q.length < 1000) q.push([m, [].slice.call(arguments)]); };
    });
${load}
  })(window, document);

  pug.init(${init});
</script>`

export const oneTagSnippet = (attributes: Record<string, string>) => {
  const lines = Object.entries(attributes).map(([name, value]) => `  ${name}="${value}"`)
  return ['<script', '  async', ...lines, '></script>'].join('\n')
}

// Order is the source of truth; PlatformId is derived so the union can't drift from the tab list.
// Adding a platform = one entry here + one in PLATFORMS (the total Record makes the latter a
// compile error if forgotten).
export const PLATFORM_ORDER = [
  'web',
  'script',
  'android',
  'ios',
  'react-native',
  'flutter',
  'node',
  'go',
  'ruby',
] as const

export type PlatformId = (typeof PLATFORM_ORDER)[number]

// One labeled code block in a platform's setup flow. `code` receives the
// project's identifiers so client snippets can interpolate them; sections that don't need them
// (install commands, and the server snippets, which read the secret key from the environment)
// ignore both args.
//
// `credential` states which of them the snippet actually bakes in, so the setup screen knows whether
// the block is waiting on a fetched key. Required, not optional: a new section is a compile error
// until it answers, which is how this module keeps the rest of its metadata honest (see
// PLATFORM_ORDER above).
export type CodeSection = {
  label: MessageDescriptor
  credential: 'public' | 'none'
  code: (projectId: string, publicKey: string) => string
  lang?: LanguageName
  // Another way to take the step before it.
  alternative?: boolean
  // Its name in our own analytics, where the label has changed since and the count goes on.
  trackAs?: string
}

// A client SDK sends its first event by itself (page_view, or app_open in an app), so starting it is the last step. The
// sample user and event stay out of that snippet, or whoever pastes it sends them.
const START = {
  label: msg`Add this where your app starts`,
  credential: 'public',
  trackAs: 'Initialize & track',
} as const
const LATER = {
  label: msg`Say who your users are, and track what they do.`,
  credential: 'none',
  trackAs: 'Identify & track',
} as const
const LATER_ON_A_SERVER = {
  label: msg`Say who your users are.`,
  credential: 'none',
  trackAs: 'Identify',
} as const

// What to do once the code is in, and what its events come from.
const SITE = {
  sender: msg`Your site`,
  title: msg`Open your site`,
  text: msg`Your visit becomes the first event. It can take 15 seconds to show up here.`,
}
const APP = {
  sender: msg`Your app`,
  title: msg`Run your app`,
  text: msg`Its launch becomes the first event. It can take 15 seconds to show up here.`,
}
const SERVER = {
  sender: msg`Your server`,
  title: msg`Run your server`,
  text: msg`The sample purchase becomes the first event. It can take 15 seconds to show up here.`,
}

export type Platform = {
  // A string is the name its maker gave it.
  label: MessageDescriptor | string
  icon: string
  docsUrl: string
  // Each a numbered step, but for an alternative.
  sections: CodeSection[]
  // What a first event doesn't need.
  later: CodeSection
  run: { sender: MessageDescriptor; title: MessageDescriptor; text: MessageDescriptor }
  // Set when the platform authenticates with a private key. Its snippet reads that key from the
  // environment rather than interpolating it, and a project does not come with one, so the setup
  // screen points at the settings page, the only place to mint one and see it (once).
  needsPrivateKey?: boolean
}

export const PLATFORMS: Record<PlatformId, Platform> = {
  web: {
    label: msg`Web`,
    icon: '/sdk/javascript.svg',
    docsUrl: `${DOCS_BASE}/web/`,
    run: SITE,
    sections: [
      { label: msg`Install`, credential: 'none', code: () => 'npm install @pug-sh/browser' },
      {
        ...START,
        code: (projectId, publicKey) => `import { init } from '@pug-sh/browser'

init('${projectId}', {
  apiKey: '${publicKey}',
  // Using a consent banner? Drop this and call
  // setTrackingConsent('granted') from it
  trackingConsent: 'granted',
})`,
      },
    ],
    later: {
      ...LATER,
      code: () => `import { identify, track } from '@pug-sh/browser'

// Tie events to a user once they sign in
identify('user_123', {
  email: 'ada@example.com',
  plan: 'pro',
})

// Track what they do
track('signup', { method: 'google' })`,
    },
  },
  script: {
    label: msg`Script`,
    icon: '/sdk/html5.svg',
    docsUrl: `${DOCS_BASE}/web/#loader-snippet`,
    run: SITE,
    sections: [
      {
        label: msg`Add to your <head>`,
        credential: 'public',
        code: (projectId, publicKey) =>
          loaderSnippet(
            `    var s = d.createElement('script');
    s.async = true;
    s.src = '${PUG_CDN_URL}';
    s.onerror = function () { console.warn('[Pug SDK] Failed to load ' + s.src); };
    d.head.appendChild(s);`,
            `'${projectId}', {
    apiKey: '${publicKey}',
  }`,
          ),
      },
      {
        label: msg`Or, under a strict CSP (no inline script)`,
        credential: 'public',
        alternative: true,
        code: (projectId, publicKey) =>
          oneTagSnippet({ src: PUG_CDN_URL, 'data-project-id': projectId, 'data-api-key': publicKey }),
      },
    ],
    later: {
      ...LATER,
      code: () => `// When a visitor accepts cookies
pug.setTrackingConsent('granted')

// Then tie events to a user once they sign in
pug.identify('user_123', {
  email: 'ada@example.com',
  plan: 'pro',
})

// Track what they do, with or without cookies
pug.track('signup', { method: 'google' })`,
    },
  },
  android: {
    label: 'Android',
    icon: '/sdk/android.svg',
    docsUrl: `${DOCS_BASE}/android/`,
    run: APP,
    sections: [
      {
        label: msg`Install`,
        credential: 'none',
        lang: 'kotlin',
        code: () => `// app/build.gradle.kts
dependencies {
    implementation("sh.pug:android:${PUG_ANDROID_VERSION}")
}`,
      },
      {
        ...START,
        lang: 'kotlin',
        code: (projectId, publicKey) => `import android.app.Application
import sh.pug.android.Options
import sh.pug.android.Pug

// Register it in AndroidManifest.xml:
// <application android:name=".App">
class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Pug.init(
            this,
            "${projectId}",
            Options("${publicKey}")
        )
    }
}`,
      },
    ],
    later: {
      ...LATER,
      lang: 'kotlin',
      code: () => `// Tie events to a user once they sign in
Pug.identify(
    "user_123",
    mapOf(
        "email" to "ada@example.com",
        "plan" to "pro"
    )
)

// Track what they do
Pug.track.signup(method = "google")`,
    },
  },
  ios: {
    label: 'iOS',
    icon: '/sdk/ios.svg',
    docsUrl: `${DOCS_BASE}/ios/`,
    run: APP,
    sections: [
      {
        label: msg`Install in Xcode: File > Add Package Dependencies`,
        credential: 'none',
        code: () => 'https://github.com/pug-sh/sdk-ios',
      },
      {
        ...START,
        lang: 'swift',
        code: (projectId, publicKey) => `import Pug
import SwiftUI

@main
struct MyApp: App {
  // In a UIKit app, call Pug.initialize in
  // application(_:didFinishLaunchingWithOptions:)
  init() {
    do {
      try Pug.initialize(
        projectId: "${projectId}",
        options: Pug.Options(apiKey: "${publicKey}")
      )
    } catch {
      assertionFailure("Pug was not started: \\(error)")
    }
  }

  var body: some Scene {
    WindowGroup { ContentView() }
  }
}`,
      },
    ],
    later: {
      ...LATER,
      lang: 'swift',
      code: () => `// Tie events to a user once they sign in
Pug.identify(
  "user_123",
  traits: [
    "email": "ada@example.com",
    "plan": "pro",
  ]
)

// Track what they do
Pug.track.signup(method: "google")`,
    },
  },
  'react-native': {
    label: 'React Native',
    icon: '/sdk/react.svg',
    docsUrl: `${DOCS_BASE}/react-native/`,
    run: APP,
    sections: [
      { label: msg`Install, then rebuild the app`, credential: 'none', code: () => 'npm install @pug-sh/react-native' },
      {
        ...START,
        code: (projectId, publicKey) => `import { init } from '@pug-sh/react-native'

// At the top of your entry file, outside any component
init('${projectId}', {
  apiKey: '${publicKey}',
})`,
      },
    ],
    later: {
      ...LATER,
      code: () => `import { identify, track } from '@pug-sh/react-native'

// Tie events to a user once they sign in
identify('user_123', {
  email: 'ada@example.com',
  plan: 'pro',
})

// Track what they do
track('signup', { method: 'google' })`,
    },
  },
  flutter: {
    label: 'Flutter',
    icon: '/sdk/flutter.svg',
    docsUrl: `${DOCS_BASE}/flutter/`,
    run: APP,
    sections: [
      { label: msg`Install`, credential: 'none', code: () => 'flutter pub add pug_flutter' },
      {
        ...START,
        code: (projectId, publicKey) => `import 'package:pug_flutter/pug_flutter.dart';

await Pug.init(
  '${projectId}',
  const PugOptions(apiKey: '${publicKey}'),
);`,
      },
    ],
    later: {
      ...LATER,
      code: () => `import 'package:pug_flutter/pug_flutter.dart';

// Tie events to a user once they sign in
await Pug.identify(
  'user_123',
  traits: {
    'email': 'ada@example.com',
    'plan': 'pro',
  },
);

// Track what they do
Pug.track.signup(method: 'google');`,
    },
  },
  node: {
    label: 'Node',
    icon: '/sdk/nodejs.svg',
    docsUrl: `${DOCS_BASE}/node/`,
    run: SERVER,
    needsPrivateKey: true,
    sections: [
      { label: msg`Install`, credential: 'none', code: () => 'npm install @pug-sh/node' },
      {
        label: msg`Initialize & track`,
        credential: 'none',
        code: () => `import { Pug } from '@pug-sh/node'

// Your private key, from the environment (never hardcode it)
const pug = new Pug({ apiKey: process.env.PUG_API_KEY })

pug.track('user_123', 'purchase', {
  amount: 49,
  currency: 'USD',
})

// Drain on shutdown so no queued events are lost
await pug.close()`,
      },
    ],
    later: {
      ...LATER_ON_A_SERVER,
      code: () => `pug.identify('user_123', {
  email: 'ada@example.com',
  plan: 'pro',
})`,
    },
  },
  go: {
    label: 'Go',
    icon: '/sdk/go.svg',
    docsUrl: `${DOCS_BASE}/go/`,
    run: SERVER,
    needsPrivateKey: true,
    sections: [
      { label: msg`Install`, credential: 'none', code: () => 'go get github.com/pug-sh/sdk-go' },
      {
        label: msg`Initialize & track`,
        credential: 'none',
        lang: 'go',
        code: () => `import (
	"context"
	"log"
	"os"

	pug "github.com/pug-sh/sdk-go"
)

// Your private key, from the environment (never hardcode it)
client, err := pug.New(pug.Options{
	APIKey: os.Getenv("PUG_API_KEY"),
})
if err != nil {
	log.Fatal(err)
}

client.Track("user_123", "purchase",
	pug.Float("amount", 49),
	pug.String("currency", "USD"),
)

// Drain on shutdown so no queued events are lost
client.Close(context.Background())`,
      },
    ],
    later: {
      ...LATER_ON_A_SERVER,
      lang: 'go',
      code: () => `client.Identify("user_123",
	pug.Email("ada@example.com"),
	pug.String("plan", "pro"),
)`,
    },
  },
  ruby: {
    label: 'Ruby',
    icon: '/sdk/rubygems.svg',
    docsUrl: `${DOCS_BASE}/ruby/`,
    run: SERVER,
    needsPrivateKey: true,
    sections: [
      { label: msg`Install`, credential: 'none', code: () => 'bundle add pug-sh' },
      {
        label: msg`Initialize & track`,
        credential: 'none',
        lang: 'ruby',
        code: () => `require "pug"

# Your private key, from the environment (never hardcode it)
pug = Pug::Client.new(api_key: ENV.fetch("PUG_API_KEY"))

pug.track("user_123", "purchase", amount: 49, currency: "USD")

# Drain on shutdown so no buffered events are lost
pug.close`,
      },
    ],
    later: {
      ...LATER_ON_A_SERVER,
      lang: 'ruby',
      code: () => `pug.identify(
  "user_123",
  email: "ada@example.com",
  plan: "pro"
)`,
    },
  },
}

export const platformLabel = (id: PlatformId) => {
  const { label } = PLATFORMS[id]
  return typeof label === 'string' ? label : i18n._(label)
}
