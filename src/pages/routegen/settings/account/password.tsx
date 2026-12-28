import { zodResolver } from '@hookform/resolvers/zod'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { customersRPCAtom } from '@/api/rpc'
import BusyLabel from '@/components/busy-label'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { toastRPCError } from '@/lib/rpc-error'
import { Saved, useSaved } from '../saved'
import SettingRow from '../setting-row'

// max 72 mirrors the proto string.max_bytes (bcrypt's limit). The protovalidate
// interceptor is the byte-accurate safety net for multi-byte input.
const passwordSchema = () =>
  z
    .object({
      password: z
        .string()
        .min(6, t`Password must be at least 6 characters`)
        .max(72, t`Password must be at most 72 characters`),
      confirm: z.string().min(1, t`Please confirm your password`),
    })
    .refine(data => data.password === data.confirm, {
      message: t`Passwords do not match`,
      path: ['confirm'],
    })

type PasswordFormData = z.infer<ReturnType<typeof passwordSchema>>

const Password = () => {
  const customersRPC = useAtomValue(customersRPCAtom)
  const { saved, flashSaved } = useSaved()
  const [open, setOpen] = useState(false)
  const [visible, setVisible] = useState(false)
  const form = useForm<PasswordFormData>({
    resolver: zodResolver(passwordSchema()),
    defaultValues: { password: '', confirm: '' },
  })
  const { errors, isSubmitting } = form.formState

  // Don't leave the plaintext password sitting in controlled inputs/state.
  const close = () => {
    setOpen(false)
    setVisible(false)
    form.reset()
  }

  const save = async ({ password }: PasswordFormData) => {
    try {
      await customersRPC.setPassword({ password })
    } catch (err) {
      toastRPCError(err, t`Failed to set password`)
      return
    }
    close()
    flashSaved()
  }

  return (
    <SettingRow
      label={t`Password`}
      description={t`Lets you sign in without a link by email.`}
      field
      control={
        open ? (
          <form
            onSubmit={form.handleSubmit(save)}
            onKeyDown={e => {
              if (e.key === 'Escape' && !isSubmitting) close()
            }}
            className="space-y-3"
          >
            <Field data-invalid={!!errors.password}>
              <FieldLabel htmlFor="new-password">
                <Trans>New password</Trans>
              </FieldLabel>
              <div className="relative">
                <Input
                  {...form.register('password')}
                  id="new-password"
                  type={visible ? 'text' : 'password'}
                  className="pr-9"
                  autoFocus
                  readOnly={isSubmitting}
                  aria-invalid={!!errors.password}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  onClick={() => setVisible(!visible)}
                  aria-label={visible ? t`Hide password` : t`Show password`}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                  tabIndex={-1}
                >
                  {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              {errors.password && <FieldError errors={[errors.password]} />}
            </Field>
            <Field data-invalid={!!errors.confirm}>
              <FieldLabel htmlFor="confirm-password">
                <Trans>Confirm password</Trans>
              </FieldLabel>
              <Input
                {...form.register('confirm')}
                id="confirm-password"
                type="password"
                readOnly={isSubmitting}
                aria-invalid={!!errors.confirm}
                autoComplete="new-password"
              />
              {errors.confirm && <FieldError errors={[errors.confirm]} />}
            </Field>
            <div className="flex items-center gap-2">
              <Button type="submit" variant="outline" size="sm" disabled={isSubmitting}>
                <BusyLabel busy={isSubmitting}>
                  <Trans>Set password</Trans>
                </BusyLabel>
              </Button>
              <Button variant="ghost" size="sm" onClick={close} disabled={isSubmitting}>
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
              <Trans>Set password</Trans>
            </Button>
            {saved && <Saved>{t`Password updated`}</Saved>}
          </div>
        )
      }
    />
  )
}

export default Password
