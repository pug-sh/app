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
import { rpcErrorMessage } from '@/lib/rpc-error'

// Only what is easy to get wrong: the server has the whole rule.
const WITH_PATH = /^(https:\/\/)?[^\s/?#]+\.[^\s/?#]+\/[^\s/?#][^\s?#]*$/i

const addressSchema = () =>
  z.object({
    address: z.string().trim().regex(WITH_PATH, t`Enter an address with a path, such as www.example.com/data`),
  })
type AddressFormData = z.infer<ReturnType<typeof addressSchema>>

// Where the proxy is going to run. `onAdd` rejects with the server's refusal, which then stands below the field.
export const AddressForm = ({
  isRunning,
  onAdd,
  onCancel,
}: {
  // Whether the proxy is there already, so that nobody has to pick a path for it.
  isRunning: boolean
  onAdd: (address: string) => Promise<void>
  onCancel?: () => void
}) => {
  const { formState, handleSubmit, register, setError } = useForm<AddressFormData>({
    resolver: zodResolver(addressSchema()),
    defaultValues: { address: '' },
  })
  const { errors, isSubmitting } = formState

  const add = async ({ address }: AddressFormData) => {
    try {
      await onAdd(address)
    } catch (err) {
      setError('address', { message: rpcErrorMessage(err, t`Failed to add the address`) })
    }
  }

  return (
    <form onSubmit={handleSubmit(add)}>
      <Field data-invalid={!!errors.address}>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            {...register('address')}
            // oxlint-disable-next-line pug/no-bare-text -- an example address
            placeholder="www.example.com/data"
            translate="no"
            aria-label={t`Address of your proxy`}
            aria-invalid={!!errors.address}
            autoFocus={!!onCancel}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={500}
            readOnly={isSubmitting}
            className="max-w-xs font-mono"
            onKeyDown={e => {
              if (e.key === 'Escape' && !isSubmitting && !isComposing(e)) onCancel?.()
            }}
          />
          <Button type="submit" disabled={isSubmitting}>
            <BusyLabel busy={isSubmitting}>
              <Trans>Set up</Trans>
            </BusyLabel>
          </Button>
          {onCancel && (
            <Button type="button" variant="ghost" onClick={onCancel} disabled={isSubmitting}>
              <Trans>Cancel</Trans>
            </Button>
          )}
        </div>
        {errors.address && <FieldError errors={[errors.address]} />}
      </Field>
      {!isRunning && (
        <p className="mt-2 text-xs text-muted-foreground">
          <Trans>Your site has to run through Cloudflare. Pick a path it doesn't use yet.</Trans>
        </p>
      )}
    </form>
  )
}
