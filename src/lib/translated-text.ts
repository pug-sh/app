import { t } from '@lingui/core/macro'
import { i18n, withoutCountries } from './language'

// Page translators swap out text nodes React still holds, so its next insertBefore or removeChild on one throws
// NotFoundError (facebook/react#11538). Append or skip instead.
export const tolerateTranslatedText = () => {
  const { insertBefore, removeChild } = Node.prototype
  Node.prototype.insertBefore = function (node, child) {
    insertBefore.call(this, node, child?.parentNode === this ? child : null)
    return node
  }
  Node.prototype.removeChild = function (child) {
    if (child.parentNode === this) removeChild.call(this, child)
    return child
  }
}

// Each browser translates a page in its own way and few leave a mark, but every one has to change its words. So this
// waits for a word nobody sees to change. It is clipped, since Firefox passes over text with no size or no opacity.
export const onPageTranslated = (tell: (language: string) => void) => {
  const word = document.createElement('span')
  word.className = 'fixed top-0 left-0 select-none [clip-path:inset(50%)]'
  word.setAttribute('aria-hidden', 'true')
  word.textContent = t`Overview`
  document.body.append(word)

  const watcher = new MutationObserver(() => {
    watcher.disconnect()
    // Chrome and Firefox name the new language on the page. Where nothing does, it is most likely the first of the
    // browser's own that the page wasn't in already.
    const languages = withoutCountries([document.documentElement.lang, ...navigator.languages])
    tell(languages.find(language => language !== i18n.locale) ?? 'unknown')
  })
  watcher.observe(word, { childList: true, characterData: true, subtree: true })
}
