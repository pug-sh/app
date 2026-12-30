import { zodResolver } from '@hookform/resolvers/zod'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Lock } from 'lucide-react'
import { useId, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import type { Dashboard } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import BusyLabel from '@/components/busy-label'
import PasswordInput from '@/components/password-input'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { useTakeBack } from '@/hooks/use-take-back'
import { isComposing } from '@/lib/composing'
import type { ShareChange } from '../dashboard.atoms'

// Counted as the server does: characters for the least, and bytes for the most, where a Russian letter takes two and a
// Chinese one three.
const schema = () =>
  z.object({
    password: z
      .string()
      .refine(password => [...password].length >= 6, t`Password must be at least 6 characters`)
      .refine(
        password => new TextEncoder().encode(password).length <= 72,
        t`This password is too long. Use a shorter one.`,
      ),
  })

const PasswordForm = ({
  shareId,
  replaces,
  busy,
  onSave,
  onClose,
}: {
  shareId: string
  replaces: boolean
  busy: boolean
  onSave: (password: string) => Promise<boolean>
  onClose: () => void
}) => {
  const id = useId()
  const form = useForm({ resolver: zodResolver(schema()), defaultValues: { password: '' } })
  const { errors, isDirty, isSubmitting } = form.formState

  const save = async ({ password }: { password: string }) => {
    if (await onSave(password)) onClose()
  }

  return (
    <form
      onSubmit={form.handleSubmit(save)}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !replaces || isComposing(event)) return
        // Goes back to the password there is, and the box around it stays open.
        event.stopPropagation()
        if (!isSubmitting) onClose()
      }}
    >
      <Field data-invalid={!!errors.password} className="gap-1.5">
        <FieldLabel htmlFor={id} className="text-xs text-muted-foreground">
          {replaces ? t`New password` : t`Password (optional)`}
        </FieldLabel>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <PasswordInput
              {...form.register('password')}
              id={id}
              shareId={shareId}
              autoComplete="new-password"
              aria-invalid={!!errors.password}
              readOnly={isSubmitting}
              autoFocus={replaces}
            />
          </div>
          {isDirty && (
            // The field turns all in it red when the password is refused.
            <Button type="submit" variant="outline" disabled={busy} className="text-foreground">
              <BusyLabel busy={isSubmitting}>
                <Trans>Save</Trans>
              </BusyLabel>
            </Button>
          )}
        </div>
        {errors.password && <FieldError errors={[errors.password]} className="text-xs" />}
        {replaces && (
          <p className="text-xs text-muted-foreground">
            <Trans>The old one stops working at once.</Trans>
          </p>
        )}
      </Field>
    </form>
  )
}

/** The password of a dashboard's link. The server keeps no copy to show again, so a forgotten one is replaced. */
export const SharePassword = ({
  dashboard: { shareId, hasSharePassword },
  busy,
  onShare,
}: {
  dashboard: Dashboard
  // Whether any change of the sharing is under way, this one's or the switch's.
  busy: boolean
  onShare: (change: ShareChange) => Promise<boolean>
}) => {
  const [changing, setChanging] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const question = useTakeBack(confirming, () => setConfirming(false))

  if (!hasSharePassword || changing) {
    return (
      <PasswordForm
        shareId={shareId}
        replaces={hasSharePassword}
        busy={busy}
        onSave={sharePassword => onShare({ sharePassword })}
        onClose={() => setChanging(false)}
      />
    )
  }

  const remove = async () => {
    setRemoving(true)
    await onShare({ sharePassword: '' })
    setRemoving(false)
    setConfirming(false)
  }

  return (
    <div className="flex items-center gap-1">
      <Lock className="size-3.5 text-muted-foreground" aria-hidden />
      <span className="mr-auto pl-1 text-sm">
        <Trans>Password</Trans>
      </span>
      <Button variant="ghost" size="xs" disabled={busy} onClick={() => setChanging(true)}>
        <Trans>Change</Trans>
      </Button>
      <Button
        ref={question}
        variant="ghost"
        size="xs"
        disabled={busy}
        onClick={() => (confirming ? remove() : setConfirming(true))}
        className={confirming ? 'text-negative hover:text-negative' : undefined}
      >
        <BusyLabel busy={removing}>{confirming ? t`Remove?` : t`Remove`}</BusyLabel>
      </Button>
    </div>
  )
}
