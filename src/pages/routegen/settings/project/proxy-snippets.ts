// oxlint-disable lingui/no-unlocalized-strings -- code to paste

// The code of a site that has a proxy of its own: events go through it, and so does the script if the site has a tag.

import { loaderSnippet, oneTagSnippet, PUG_CDN_URL, PUG_CDN_VERSION } from '../../overview/setup-platforms'
import { EVENTS_URL } from '../server-url'

type Snippet = (projectId: string, publicKey: string, address: string) => string

// The first browser SDK that knows `fallbackEndpoint`. An older one ignores it, and loses what the proxy doesn't take.
export const FALLBACK_SINCE = '0.1.17'

// Pug's server hands the bundle out under this name too. A block list may name pug.min.js one day, and pasted code stays.
const scriptAt = (address: string) => `https://${address}/${PUG_CDN_VERSION}/main.js`

export const npmCode: Snippet = (projectId, publicKey, address) => `init('${projectId}', {
  apiKey: '${publicKey}',
  endpoint: 'https://${address}',
  fallbackEndpoint: '${EVENTS_URL}',
})`

// A site may answer a route that is gone with a page of its own, which a browser takes for the script without an error.
export const loaderCode: Snippet = (projectId, publicKey, address) =>
  loaderSnippet(
    `    function load(src, next) {
      var s = d.createElement('script');
      s.async = true;
      s.src = src;
      s.onload = s.onerror = function () {
        if (w.pug.__loaded) return;
        if (next) load(next); else console.warn('[Pug SDK] Failed to load ' + src);
      };
      d.head.appendChild(s);
    }
    load(
      '${scriptAt(address)}',
      '${PUG_CDN_URL}'
    );`,
    `'${projectId}', {
    apiKey: '${publicKey}',
    endpoint: 'https://${address}',
    fallbackEndpoint: '${EVENTS_URL}',
  }`,
  )

export const oneTagCode: Snippet = (projectId, publicKey, address) =>
  oneTagSnippet({
    src: scriptAt(address),
    'data-project-id': projectId,
    'data-api-key': publicKey,
    'data-endpoint': `https://${address}`,
    'data-fallback-endpoint': EVENTS_URL,
  })
