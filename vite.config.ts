import { readFileSync } from 'node:fs'
import path from 'node:path'
import { lingui } from '@lingui/vite-plugin'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { preconnectLinks } from './scripts/preconnect-links.ts'

// Generated from logo.svg rather than committed alongside it, so the artwork has one
// source. It can't be logo.svg itself: that file's <img> sites sit on app-themed
// surfaces, and this query tracks the OS scheme.
const PLATE_QUERY = `<style>
  @media (prefers-color-scheme: light) { #badge-plate { display: none } }
</style>
`

// Imported only by lazy routes, so they load with those routes rather than in vendor-misc on first paint.
const ROUTE_ONLY_PACKAGES =
  /\/node_modules\/(react-grid-layout|react-draggable|react-resizable|react-hook-form|@hookform\/resolvers|oidc-client-ts|sugar-high|@number-flow\/react|number-flow|@rrweb\/replay)\//

const faviconFromLogo = (): Plugin => {
  const render = () => {
    const logo = readFileSync(path.resolve(import.meta.dirname, 'public/logo.svg'), 'utf8')
    const faviconSvg = logo.replace(/<rect\b[^>]*\bid="badge-plate"/, match => `${PLATE_QUERY}${match}`)
    // Fail loudly: a renamed id would otherwise ship a favicon that keeps the plate on light.
    if (faviconSvg === logo)
      throw new Error('logo.svg has no #badge-plate rect, so the favicon plate query would not apply')
    return faviconSvg
  }

  return {
    name: 'favicon-from-logo',
    configureServer(server) {
      server.middlewares.use('/favicon.svg', (_req, res) => {
        res.setHeader('Content-Type', 'image/svg+xml')
        res.end(render())
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'favicon.svg', source: render() })
    },
  }
}

// For a name that doesn't fit its cell of a treemap, where upstream leaves the cell blank: the longest start of it that
// does, of four letters or more. On one line, since a patch moves none.
const CUT_NAME = `export function fitLabel(polygon, options) {
  const whole = fitWhole(polygon, options);
  if (whole) return whole;
  const letters = [...options.name];
  let longest = null;
  for (let low = 4, high = letters.length - 1; low <= high; ) {
    const middle = Math.ceil((low + high) / 2);
    const name = letters.slice(0, middle).join("").trimEnd() + "…";
    const cut = fitWhole(polygon, { ...options, name });
    if (cut) longest = cut;
    if (cut) low = middle + 1;
    else high = middle - 1;
  }
  return longest;
}`.replaceAll('\n', ' ')

// bklit pads the y-domain a tenth past the peak, then rounds it at d3's default ten ticks while labelling five, so plots
// topped out well above the data in an unlabelled strip. Round the bare peak at Y_TICK_COUNT (insights/charts/common.ts).
const CHART_PATCHES: Record<string, [from: string, to: string][]> = {
  'y-domain-utils.ts': [
    ['scaleLinear().domain(domain).nice().range([0, 1])', 'scaleLinear().domain(domain).nice(6).range([0, 1])'],
    ['const top = maxValue <= 0 ? 100 : maxValue * 1.1;', 'const top = maxValue <= 0 ? 100 : maxValue;'],
    ['return [0, maxValue <= 0 ? 100 : maxValue * 1.1];', 'return [0, maxValue <= 0 ? 100 : maxValue];'],
    ['return [0, (maxValue > 0 ? maxValue : 100) * 1.1];', 'return [0, maxValue > 0 ? maxValue : 100];'],
  ],
  // Upstream puts a bar at its date but makes them all as wide as an average month allows, so February's and March's
  // nearly touched. Here each gets the same room. Only a chart of bars has an inset, and it has a row for every bucket.
  'time-series-chart-shell.tsx': [
    [
      'return scaleTime()\n      .domain([minTime, maxTime])\n      .range([xEdgeInset, innerWidth - xEdgeInset]);',
      'const bars = xEdgeInset > 0 && !xDomain; return scaleTime()\n      .domain(bars ? plotData.map(xAccessor) : [minTime, maxTime])\n      .range(bars ? plotData.map((_, i) => (2 * i + 1) * xEdgeInset) : [xEdgeInset, innerWidth - xEdgeInset]);',
    ],
  ],
  // Upstream draws the box under the pointer in its chart, where a dashboard's tile cuts it. Here it lies over the page,
  // and moves up where the window ends: at once, since a box that glides there is cut until it arrives.
  'tooltip/tooltip-box.tsx': [
    [
      'import { chartCssVars, useChartPortalContainer } from "../chart-context";',
      'import { chartCssVars, useChartPortalContainer } from "../chart-context"; import { placeBox, useBoxLayer } from "@/pages/routegen/insights/charts/box-layer";',
    ],
    [
      'const { tooltipBoxSpring } = useChartConfig();',
      'const chart = container; container = useBoxLayer(chart); const { tooltipBoxSpring } = useChartConfig();',
    ],
    [
      'const updateFlip = () =>',
      'Object.assign(target, placeBox({ ...target, top: topOverride ?? target.top, width: tooltipWidthRef.current, height: tooltipHeightRef.current, x, offset }, { left: animatedLeft, top: animatedTop }, chart, container)); const updateFlip = () =>',
    ],
    [
      'if (topOverride === undefined) {\n        moveTo(animatedTop, ty, snap);',
      '{\n        moveTo(animatedTop, ty, snap || topOverride !== undefined);',
    ],
    ['(topOverride ?? animatedTop)', 'animatedTop'],
    // With every render, since a new answer can move the chart without changing anything in this list.
    ['place(false);\n  }, [', 'place(false);\n  }, void ['],
  ],
  // Only a chart of named bars takes its scale from here.
  'y-axis-scales.ts': [['.domain(domain)\n      .nice()', '.domain(domain)\n      .nice(6)']],
  // Treemap's accessible table takes a formatter. Use it for the drawn cells as well, and name a cell by formatRow,
  // since upstream says "33% of Series" in every language, and of values that don't add up.
  'treemap/treemap-chart.tsx': [
    [
      'const format = useFormat(formatOptions, prefix, suffix);',
      'const defaultFormat = useFormat(formatOptions, prefix, suffix); const format = (typeof accessibility === "object" && accessibility.formatValue) || defaultFormat;',
    ],
    [
      'function markCells(svg: SVGSVGElement | null, scene: Scene) {',
      'function markCells(svg: SVGSVGElement | null, scene: Scene, speak?: (cell: unknown) => string) {',
    ],
    [
      'markCells(svgRef.current, scene);',
      'markCells(svgRef.current, scene, typeof accessibility === "object" ? accessibility.formatRow : undefined);',
    ],
    ['`${node.name}, ${format(node.value)}, ${share}% of ${parent.name}`', 'speak?.(node) ?? node.name'],
    ['aria-label={`Treemap of ${root.name}`}', ''],
  ],
  // Of two series called A, the second has the id "A (2)", which stays when that becomes its name.
  'treemap/treemap-hierarchy.ts': [['node.id === other.id &&', 'node.id === other.id && node.name === other.name &&']],
  // A name breaks after /, - and _ as well as at a space.
  'treemap/treemap-label-fit.ts': [
    ['name.split(" ")', 'name.split(/(?<=[^ /_-][ /_-]+)/)'],
    ['words.slice(0, i).join(" ")', 'words.slice(0, i).join("").trim()'],
    ['words.slice(i).join(" ")', 'words.slice(i).join("").trim()'],
    ['export function fitLabel(', 'function fitWhole('],
    ['/** Whether every corner', `${CUT_NAME} /** Whether every corner`],
  ],
  // The app has two weights.
  'treemap/treemap-engine.ts': [
    ['export const NAME_WEIGHT = 560;', 'export const NAME_WEIGHT = 500;'],
    ['export const VALUE_WEIGHT = 450;', 'export const VALUE_WEIGHT = 400;'],
  ],
  // The table under it for screen readers, of one level: "Part of" and "Share of parent" have no words of ours.
  'hierarchy-description.ts': [
    ['{ key: "parent", label: "Part of" },', ''],
    ['{ key: "share", label: "Share of parent" },', ''],
    ['node.parent,', ''],
    ['percent(node.value, node.parentValue),', ''],
  ],
}
const patchVendoredCharts = (): Plugin => ({
  name: 'patch-vendored-charts',
  enforce: 'pre',
  transform(code, id) {
    const [path, query] = id.split('?')
    const [, file] = path.split('/components/charts/')
    const patches = CHART_PATCHES[file]
    // Vite has already serialized the source for raw imports.
    if (!patches || new URLSearchParams(query).has('raw')) return
    const patched = patches.reduce((source, [from, to]) => {
      if (!source.includes(from)) throw new Error(`${file} changed upstream; re-check: ${from}`)
      return source.replace(from, to)
    }, code)
    // No patch moves a line, so the file's own source map still holds.
    return { code: patched, map: null }
  },
})

const PRECONNECTS_MARKER = '<!-- preconnects -->'

// Written at build time from the build's own settings, so an air-gapped index.html names no outside host.
const preconnects = (): Plugin => {
  let env: Record<string, string> = {}

  return {
    name: 'preconnects',
    configResolved(config) {
      env = config.env
    },
    transformIndexHtml(html) {
      // Fail loudly: a moved marker would otherwise ship a page with no preconnects, or one still holding the comment.
      if (!html.includes(PRECONNECTS_MARKER)) throw new Error(`index.html has no ${PRECONNECTS_MARKER} marker`)
      return html.replace(PRECONNECTS_MARKER, () => preconnectLinks(env).join('\n    '))
    },
  }
}

// The sentry CLI (0.49) sees a chunk's debug ID only in quotes, and the minifier turns them into backticks, so the CLI
// prepends a second snippet to each upload and every frame maps a line off. A one-for-one swap leaves the maps valid.
const DEBUG_ID_IN_BACKTICKS = /(\._sentryDebugIds\[[$\w]+\]=)`([0-9a-f-]{36})`/
const QUOTED_DEBUG_ID = /\._sentryDebugIds\[[$\w]+\]="[0-9a-f-]{36}"/
const quoteSentryDebugIds = (): Plugin => ({
  name: 'quote-sentry-debug-ids',
  generateBundle(_, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk' || !chunk.code.includes('sentry-dbid-')) continue
      chunk.code = chunk.code.replace(DEBUG_ID_IN_BACKTICKS, '$1"$2"')
      // Fail loudly: a snippet the CLI can't see uploads maps that miss every frame, and the build still says success.
      if (!QUOTED_DEBUG_ID.test(chunk.code))
        throw new Error(`Sentry's debug ID snippet changed shape in ${chunk.fileName}`)
    }
  },
})

// `telemetry: false` below covers the plugin but not the sentry CLI it uploads through, which reports on its own.
process.env.SENTRY_CLI_NO_TELEMETRY ??= '1'

export default defineConfig({
  // react-draggable (via react-grid-layout) reads process.env.DRAGGABLE_DEBUG at
  // runtime, which throws "process is not defined" in the browser. Statically
  // replace it so dragging/resizing tiles works.
  define: {
    'process.env.DRAGGABLE_DEBUG': 'false',
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  build: {
    // A font waits for something drawn in it. The smallest of its files would be inlined into the stylesheet, and every
    // visitor would download them, in fonts no theme of theirs uses.
    assetsInlineLimit: file => (file.endsWith('.woff2') ? false : undefined),
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return

          if (id.includes('/react/') || id.includes('/react-dom/')) return 'vendor-react'
          if (id.includes('/maplibre-gl/') || id.includes('/pmtiles/') || id.includes('/protomaps-themes-base/')) {
            return 'vendor-maplibre'
          }
          // The country map's outlines, 240 kB sent, which Live's map never draws.
          if (id.includes('/topojson-client/') || id.includes('/world-atlas/')) return 'vendor-world-atlas'
          // The rules engine, which most pages never need: network/load-validator.ts asks for it when something is saved.
          if (/\/@bufbuild\/(cel|cel-spec|re2|protovalidate)\//.test(id)) return 'vendor-validation'
          if (id.includes('/@bufbuild/') || id.includes('/@connectrpc/')) return 'vendor-proto'
          // Dynamically imported by checkout.ts alone; in vendor-misc every visitor pays for it
          // on first paint.
          if (id.includes('/dodopayments-checkout/')) return 'vendor-checkout'
          // Left to the chunks that import them: the emoji picker loads both when it first opens.
          if (id.includes('/frimousse/') || id.includes('/emojibase-data/')) return
          // The SDK's session recorder, which it loads only on a page that records. No page of ours does.
          if (id.includes('/@pug-sh/browser/dist/replay/')) return
          // Own chunk so ~120KB of artwork caches separately.
          if (id.includes('/@dicebear/')) return 'vendor-avatars'
          if (id.includes('/lucide-react/')) return 'vendor-icons'
          if (id.includes('/@base-ui/')) return 'vendor-base-ui'
          if (id.includes('/tailwind-merge/') || id.includes('/class-variance-authority/') || id.includes('/clsx/')) {
            return 'vendor-style-utils'
          }
          if (ROUTE_ONLY_PACKAGES.test(id)) return
          // What libraries say in other languages, left to the chunk of each language (src/locales).
          if (/\/(zod\/v4\/locales\/(?!en\.)|react-day-picker\/.*\/locale\/|date-fns\/locale\/)/.test(id)) return

          return 'vendor-misc'
        },
      },
    },
  },
  plugins: [
    // English has no language file: without this, a production build shows an id for every text.
    lingui({ macroTransform: { macro: { descriptorFields: 'message' } } }),
    react(),
    tailwindcss(),
    faviconFromLogo(),
    patchVendoredCharts(),
    preconnects(),
    // Uploads hidden source maps and keeps them out of dist. Off without a token, so CI and local builds don't change.
    sentryVitePlugin({
      disable: !process.env.SENTRY_AUTH_TOKEN,
      telemetry: false,
      // MapLibre's worker is bundled outside the plugin, so its map would otherwise ship.
      sourcemaps: { filesToDeleteAfterUpload: ['dist/**/*.map'] },
    }),
    quoteSentryDebugIds(),
  ],
})
