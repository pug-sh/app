import { zodResolver } from '@hookform/resolvers/zod'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import BusyLabel from '@/components/busy-label'
import { Button } from '@/components/ui/button'
import { Field, FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { isComposing } from '@/lib/composing'
import { toastRPCError } from '@/lib/rpc-error'
import { Saved, useSaved } from './saved'

// trim() before min(1), or a name of nothing but spaces is stored and every list shows it blank.
export const nameSchema = (missing: string) =>
  z.object({
    name: z.string().trim().min(1, missing).max(150, t`Name must be at most 150 characters`),
  })
export type NameFormData = z.infer<ReturnType<typeof nameSchema>>

// A project's or an organization's name. Save is there only while there is something to save.
export const NameField = ({
  id,
  value,
  missing,
  onSave,
}: {
  id: string
  value: string
  missing: string
  onSave: (name: string) => Promise<void>
}) => {
  const { saved, flashSaved } = useSaved()
  const form = useForm<NameFormData>({ resolver: zodResolver(nameSchema(missing)), values: { name: value } })
  const { errors, isDirty, isSubmitting } = form.formState

  const save = async ({ name }: NameFormData) => {
    try {
      await onSave(name)
    } catch (err) {
      toastRPCError(err, t`Failed to save the name`)
      return
    }
    form.reset({ name })
    flashSaved()
  }

  return (
    <form onSubmit={form.handleSubmit(save)}>
      <Field data-invalid={!!errors.name}>
        <div className="flex items-center gap-2">
          <Input
            {...form.register('name')}
            id={id}
            maxLength={150}
            autoComplete="off"
            readOnly={isSubmitting}
            aria-invalid={!!errors.name}
            onKeyDown={e => {
              if (e.key === 'Escape' && !isSubmitting && !isComposing(e)) form.reset()
            }}
          />
          {isDirty && (
            <Button type="submit" variant="outline" disabled={isSubmitting}>
              <BusyLabel busy={isSubmitting}>
                <Trans>Save</Trans>
              </BusyLabel>
            </Button>
          )}
          {!isDirty && saved && <Saved />}
        </div>
        {errors.name && <FieldError errors={[errors.name]} />}
      </Field>
    </form>
  )
}
