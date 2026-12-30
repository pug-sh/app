import { Code, ConnectError } from '@connectrpc/connect'
import { zodResolver } from '@hookform/resolvers/zod'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useSetAtom } from 'jotai'
import { Lock } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import BusyLabel from '@/components/busy-label'
import PasswordInput from '@/components/password-input'
import { Button } from '@/components/ui/button'
import { Field, FieldError } from '@/components/ui/field'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { savedPasswordName } from './routegen/dashboards/link-password'
import { unlockSharedAtom } from './shared-dashboard.atoms'
import { Shell } from './shared-dashboard-skeleton'

const schema = () => z.object({ password: z.string().min(1, t`Enter the password`) })

/** What a shared page shows until it has its password. It says nothing of what is behind it. */
export const SharedPassword = ({
  shareId,
  isChanged,
  onGone,
}: {
  shareId: string
  // Whether dates or a granularity were picked before the password changed. The page comes back with them.
  isChanged: boolean
  onGone: () => void
}) => {
  const unlock = useSetAtom(unlockSharedAtom)
  const form = useForm({ resolver: zodResolver(schema()), defaultValues: { password: '' } })
  const { errors, isSubmitting } = form.formState

  const open = async ({ password }: { password: string }) => {
    try {
      await unlock({ shareId, password })
    } catch (err) {
      const code = err instanceof ConnectError ? err.code : undefined
      if (code === Code.NotFound) return onGone()
      const message =
        // Longer than a password can be, so nobody set this one.
        code === Code.InvalidArgument
          ? t`Wrong password. Try again.`
          : rpcErrorMessage(err, t`Something went wrong. Please try again.`)
      form.setError('password', { message })
      form.setFocus('password', { shouldSelect: true })
    }
  }

  return (
    <Shell isChanged={isChanged}>
      <div className="flex flex-col items-center py-12 text-center">
        <span className="mb-4 flex size-10 items-center justify-center rounded-full border text-muted-foreground">
          <Lock className="size-4.5" aria-hidden />
        </span>
        <h1 className="text-lg">
          <Trans>This page needs a password</Trans>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          <Trans>Whoever sent you the link knows it.</Trans>
        </p>
        <form onSubmit={form.handleSubmit(open)} className="mt-4 flex w-full max-w-78 items-start gap-2">
          <Field data-invalid={!!errors.password} className="flex-1 text-left">
            <PasswordInput
              {...form.register('password')}
              savedAs={savedPasswordName(shareId)}
              autoComplete="current-password"
              placeholder={t`Password`}
              aria-label={t`Password`}
              aria-invalid={!!errors.password}
              readOnly={isSubmitting}
              autoFocus
            />
            {errors.password && <FieldError errors={[errors.password]} />}
          </Field>
          <Button type="submit" disabled={isSubmitting}>
            <BusyLabel busy={isSubmitting}>
              <Trans>Open</Trans>
            </BusyLabel>
          </Button>
        </form>
      </div>
    </Shell>
  )
}
