import type { ESTree, Plugin, Rule } from '@oxlint/plugins'
import { isAllowedDOMAttr } from 'eslint-plugin-lingui/lib/helpers.js'

type Node = ESTree.Node

// The single words .oxlintrc.jsonc has Lingui's rule skip: most are ids, but on the page `events` is text.
const ONE_WORD = /^(?![A-Z])\S+$|^[A-Z0-9_-]+$/
const TEXT_ATTRIBUTES = new Set(['alt', 'aria-label', 'label', 'placeholder', 'title'])
const MARKS = new Set(['Trans', 'Plural', 'SelectOrdinal', 't', 'msg', 'plural', 'select', 'selectOrdinal'])

const nameOf = (node: Node) => ('name' in node && typeof node.name === 'string' ? node.name : '')
const tagOf = (node: Node | null) => (node?.type === 'JSXElement' ? nameOf(node.openingElement.name) : '')

const textOf = (node: Node) => {
  if (node.type === 'TemplateLiteral') return node.quasis.map(quasi => quasi.value.cooked).join('')
  return 'value' in node && typeof node.value === 'string' ? node.value : ''
}

// Our own <Select> has the name of a Lingui macro, so Lingui's rule skips all it holds.
const isInSelect = (node: Node | null): boolean => !!node && (tagOf(node) === 'Select' || isInSelect(node.parent))

const isExempt = (node: Node) => {
  for (let at = node.parent; at; at = at.parent) {
    if (at.type === 'TaggedTemplateExpression' || MARKS.has(tagOf(at))) return true
    if (at.type === 'CallExpression') {
      if (MARKS.has(nameOf(at.callee))) return true
      if (at.callee.type === 'MemberExpression' && nameOf(at.callee.object) === 'console') return true
    }
    if (at.type === 'JSXAttribute' && nameOf(at.name) === 'className') return true
  }
  return false
}

// The element, attribute or sentence that shows a value, looking through `a ? b : c` and `a || b`.
const shownBy = (node: Node): Node | undefined => {
  const { parent } = node
  if (parent?.type === 'JSXElement' || parent?.type === 'JSXFragment') return parent
  if (parent?.type === 'JSXAttribute' && TEXT_ATTRIBUTES.has(nameOf(parent.name))) return parent
  // `${n} ${n === 1 ? 'tile' : 'tiles'}`
  if (parent?.type === 'TemplateLiteral' && /\s/.test(textOf(parent))) return parent
  if (parent?.type === 'JSXExpressionContainer' || parent?.type === 'LogicalExpression') return shownBy(parent)
  if (parent?.type === 'ConditionalExpression' && parent.test !== node) return shownBy(parent)
}

// `${count} events` is text wherever it is built. An id has no space beside its word.
const isPhrase = (node: Node) =>
  node.type === 'TemplateLiteral' && node.quasis.some(quasi => /\p{L}\s|\s\p{L}/u.test(quasi.value.cooked ?? ''))

// Lingui skips every attribute of an SVG tag, and `title` on an HTML one.
const isSkippedAttribute = (holder?: Node) =>
  holder?.type === 'JSXAttribute' && isAllowedDOMAttr(tagOf(holder.parent.parent), nameOf(holder.name), [])

/** Reports the text that lingui/no-unlocalized-strings skips. */
const noBareText: Rule = {
  create(context) {
    const check = (node: Node) => {
      const text = textOf(node).trim()
      if (!/\p{L}/u.test(text) || isExempt(node)) return
      const holder = shownBy(node)
      if (!holder && !isPhrase(node)) return
      if (isSkippedAttribute(holder) || ONE_WORD.test(text) || isInSelect(node)) {
        context.report({ node, message: `"${text}" is not marked for translation. Wrap it with t\`\` or <Trans>.` })
      }
    }
    return {
      JSXText: check,
      Literal: check,
      TemplateLiteral: check,
      // `t({ message: open ? 'Hide' : 'Show' })`
      '[callee.name=/^(t|msg)$/] > * > [key.name="message"] > ConditionalExpression': (node: Node) =>
        context.report({ node, message: 'Mark each text by itself: the build drops a message picked in place.' }),
    }
  },
}

/**
 * Reports `Intl` or `toLocaleString` written in place, which doesn't follow the app's language. The three names left out
 * write nothing.
 */
const formatInOnePlace: Rule = {
  create: context => ({
    ':matches([object.name="Intl"]:not([property.name=/^(getCanonicalLocales|Segmenter|supportedValuesOf)$/]), [property.name=/^toLocale(Date|Time)?String$/])':
      (node: Node) =>
        context.report({ node, message: 'Format it in src/lib/intl.ts, which follows the app’s language.' }),
  }),
}

export default {
  meta: { name: 'pug' },
  rules: { 'no-bare-text': noBareText, 'format-in-one-place': formatInOnePlace },
} satisfies Plugin
