import { t } from '@lingui/core/macro'
import { Eye, EyeOff } from 'lucide-react'
import { type ComponentProps, useState } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** A field for a password, with an eye that shows what is in it. */
const PasswordInput = ({
  shareId,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, 'type'> & {
  /**
   * The shared page that the password opens. It gives the browser a name to save it under, or the browser would fill in
   * the visitor's own password for Pug, and offer to save this one over it.
   */
  shareId?: string
}) => {
  const [visible, setVisible] = useState(false)
  return (
    <div className="relative">
      {shareId && <input type="text" autoComplete="username" value={shareId.slice(0, 8)} readOnly hidden />}
      <Input
        {...props}
        type={visible ? 'text' : 'password'}
        // Shown, it is a text like any other, and some browsers check its spelling on a server.
        spellCheck={false}
        autoCapitalize="none"
        className={cn('pr-9', className)}
      />
      <button
        type="button"
        onClick={() => setVisible(!visible)}
        aria-label={visible ? t`Hide password` : t`Show password`}
        className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
      >
        {visible ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
      </button>
    </div>
  )
}

export default PasswordInput
