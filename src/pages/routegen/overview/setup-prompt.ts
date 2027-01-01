// oxlint-disable lingui/no-unlocalized-strings -- for a coding agent, in English whatever the person speaks

import { PLATFORMS, type PlatformId } from './setup-platforms'

const EVENT_NAMES = 'https://docs.pug.sh/reference/well-known-events/index.md'

// What a coding agent needs to take the steps. People read it before they paste it, so it says everything the agent will
// do, and leaves to the SDK's page what changes with the SDK.
export const setupPrompt = (id: PlatformId, projectId: string, publicKey: string) => {
  const { docsUrl, needsPrivateKey } = PLATFORMS[id]
  const values = `   Project ID: ${projectId}
   Public key: ${publicKey} (safe to ship in client code)`

  let what = 'app'
  let start = `Install the SDK and initialize it once, where the app starts. Set these two as environment variables or build settings, and read them from there:
${values}`
  let track = 'Track the three or four actions that matter most, such as signing up or placing an order.'
  let identify = `If people can sign in, tell Pug who they are after they sign in, and reset it when they sign out.

Leave consent as the SDK has it by default, and tell me if there is something I have to decide about it.`

  if (id === 'script') {
    what = 'site'
    start = `Add the script tag from that page to the <head> of every page, not the npm package, with these two values:
${values}`
  }
  if (needsPrivateKey) {
    what = 'backend'
    start =
      'Install the SDK, create one client when the server starts, and close it when the server stops. Read its private key from the PUG_API_KEY environment variable. I set that myself: never ask me for the key or write it anywhere.'
    track = "Track the three or four things that matter most and that a browser can't see, such as a payment."
    identify = 'Tell Pug who a user is when their account is created or changes.'
  }

  return `Add Pug product analytics to this ${what}.

Before you write any code:
- Read all of ${new URL('index.md', docsUrl)} (download it with curl, since a web fetch tool may return only a summary). It is newer than your training data, so use only what it names. If you can't open it, stop and tell me.
- Read this codebase, and work out what the product does and what people come to it for.

Then:
1. ${start}
2. ${track} Use the names in ${EVENT_NAMES} wherever one fits, and spell their properties as the SDK's page does.
3. ${identify}

When you are done, tell me what you think this product does, which files you changed, which events you added, and how to run the ${what}.`
}
