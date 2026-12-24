import { getText, isAllowedDOMAttr } from 'eslint-plugin-lingui/lib/helpers.js'

// The single words .oxlintrc.jsonc has Lingui's rule skip: most are ids, but on the page `events` is text.
const ONE_WORD = /^(?![A-Z])\S+$|^[A-Z0-9_-]+$/
const TEXT_ATTRIBUTES = new Set(['alt', 'aria-label', 'label', 'placeholder', 'title'])
const PASSES_ON = new Set(['JSXExpressionContainer', 'LogicalExpression', 'ConditionalExpression'])
const MARKS = new Set(['Trans', 'Plural', 'SelectOrdinal', 't', 'msg', 'plural', 'select', 'selectOrdinal'])

// Our own <Select> has the name of a Lingui macro, so Lingui's rule skips all it holds.
const isInSelect = node => !!node && (node.openingElement?.name.name === 'Select' || isInSelect(node.parent))

const isExempt = node => {
  for (let at = node.parent; at; at = at.parent) {
    if (at.type === 'TaggedTemplateExpression') return true
    if (at.type === 'JSXElement' && MARKS.has(at.openingElement.name.name)) return true
    if (at.type === 'CallExpression' && (MARKS.has(at.callee.name) || at.callee.object?.name === 'console')) return true
    if (at.type === 'JSXAttribute' && at.name.name === 'className') return true
  }
  return false
}

// The element, attribute or sentence that shows a value, looking through `a ? b : c` and `a || b`.
const shownBy = node => {
  const { parent } = node
  if (parent.type === 'JSXElement' || parent.type === 'JSXFragment') return parent
  if (parent.type === 'JSXAttribute' && TEXT_ATTRIBUTES.has(parent.name.name)) return parent
  // `${n} ${n === 1 ? 'tile' : 'tiles'}`
  if (parent.type === 'TemplateLiteral' && parent.quasis.some(quasi => /\s/.test(quasi.value.cooked))) return parent
  if (PASSES_ON.has(parent.type) && parent.test !== node) return shownBy(parent)
}

// `${count} events` is text wherever it is built. An id has no space beside its word.
const isPhrase = node =>
  node.type === 'TemplateLiteral' && node.quasis.some(quasi => /\p{L}\s|\s\p{L}/u.test(quasi.value.cooked))

// Lingui skips every attribute of an SVG tag, and `title` on an HTML one.
const isSkippedAttribute = holder =>
  holder?.type === 'JSXAttribute' && isAllowedDOMAttr(holder.parent.name.name, holder.name.name)

/** Reports the text that lingui/no-unlocalized-strings skips. */
const noBareText = {
  create(context) {
    const check = node => {
      const text = getText(node)
      if (!/\p{L}/u.test(text) || isExempt(node)) return
      const holder = shownBy(node)
      if (!holder && !isPhrase(node)) return
      if (isSkippedAttribute(holder) || ONE_WORD.test(text) || isInSelect(node)) {
        context.report({ node, message: `"${text}" is not marked for translation. Wrap it with t\`\` or <Trans>.` })
      }
    }
    return {
      JSXText: check,
      'Literal[value=type(string)]': check,
      TemplateLiteral: check,
      // `t({ message: open ? 'Hide' : 'Show' })`
      '[callee.name=/^(t|msg)$/] > * > [key.name="message"] > ConditionalExpression': node =>
        context.report({ node, message: 'Mark each text by itself: the build drops a message picked in place.' }),
    }
  },
}

export default { meta: { name: 'pug' }, rules: { 'no-bare-text': noBareText } }
