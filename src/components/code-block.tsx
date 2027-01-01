import { t } from '@lingui/core/macro'
import { Check, Copy } from 'lucide-react'
import { useMemo } from 'react'
import { highlight, type LanguageName } from 'sugar-high'
import { Button } from '@/components/ui/button'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { cn } from '@/lib/utils'

// `copyable` is opt-out so a caller can suppress Copy for code it knows is provisional: a placeholder in it reads exactly
// like the docs' own "fill this in" convention, so a copy taken mid-load is indistinguishable from a finished snippet and
// fails only once it is running in the user's app.
//
// `marked` matches the lines that stand out, such as those to add to code that is there already.
const CodeBlock = ({
  code,
  lang,
  copyable = true,
  context,
  marked,
}: {
  code: string
  lang?: LanguageName
  copyable?: boolean
  context?: string
  marked?: RegExp
}) => {
  const { copied, copy } = useCopyToClipboard()
  // sugar-high returns an HTML string of token spans colored via `--sh-*` CSS vars (themed in
  // index.css under `.sugar-high`), with an element around each line. Safe to inject because the input is trusted: our own
  // static snippets plus what the backend issued or checked, never raw user input. (sugar-high also
  // entity-escapes the code, but the safety rests on the trusted input, not the highlighter.)
  const html = useMemo(() => {
    const lines = highlight(code, { lang }).split('\n')
    const own = code.split('\n')
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
    const tinted = (line: string) => line.replace('sh__line', 'sh__line bg-primary/10')
    return lines.map((line, i) => (marked?.test(own[i]) ? tinted(line) : line)).join('\n')
  }, [code, lang, marked])
  return (
    <div className="group relative">
      <pre
        translate="no"
        className={cn(
          'sugar-high overflow-x-auto rounded-md border border-border/50 bg-muted/50 font-mono text-xs leading-relaxed',
          marked ? 'py-3' : 'p-3 pr-10',
        )}
      >
        <code
          // A marked line reaches from edge to edge, however far the longest one scrolls.
          className={cn(marked && 'grid w-max min-w-full *:min-h-[1lh] *:pr-10 *:pl-3')}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: trusted sugar-high output, see above
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </pre>
      {copyable && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t`Copy`}
          onClick={() => copy(code, context)}
          className="absolute right-1.5 top-1.5 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:bg-muted any-pointer-coarse:opacity-100 print:hidden"
        >
          {copied ? <Check className="h-3 w-3 text-positive" /> : <Copy className="h-3 w-3" />}
        </Button>
      )}
    </div>
  )
}

export default CodeBlock
