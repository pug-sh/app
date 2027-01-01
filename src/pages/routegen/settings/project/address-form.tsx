import { zodResolver } from '@hookform/resolvers/zod'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type ReactNode, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { trackFeature } from '@/analytics/pug'
import { EndpointKind } from '@/api/genproto/dashboard/endpoints/v1/endpoints_pb'
import BusyLabel from '@/components/busy-label'
import ProjectLink from '@/components/project-link'
import { Button } from '@/components/ui/button'
import { Field, FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { isComposing } from '@/lib/composing'
import { sentenceGap } from '@/lib/intl'
import { errorReason, rpcErrorMessage } from '@/lib/rpc-error'
import { cn } from '@/lib/utils'

const { NAME, PROXY } = EndpointKind
type Kind = typeof NAME | typeof PROXY

const EXAMPLES = { [NAME]: 'data.example.com', [PROXY]: 'www.example.com/data' }

// Only what is easy to get wrong: the server has the whole rule.
const WITH_PATH = /^(https:\/\/)?[^\s/?#]+\.[^\s/?#]+\/[^\s/?#][^\s?#]*$/i
const BELOW_A_DOMAIN = /^(https:\/\/)?(?!www\.)[^\s/?#:.]+(\.[^\s/?#:.]+){2,}\.?\/?$/i

const nameRule = () =>
  t`Enter a name below your domain, without a path, such as data.example.com. It can't be one where your site is, such as www.example.com.`

const addressSchema = (kind: Kind) => {
  const address = z.string().trim()
  if (kind === NAME) return z.object({ address: address.regex(BELOW_A_DOMAIN, nameRule()) })
  return z.object({ address: address.regex(WITH_PATH, t`Enter an address with a path, such as www.example.com/data`) })
}
type AddressFormData = z.infer<ReturnType<typeof addressSchema>>

// The words that these two refusals have everywhere are about a proxy.
const refusalOf = (err: unknown, kind: Kind) => {
  const reason = kind === NAME ? errorReason(err) : undefined
  if (reason === 'ENDPOINT_ADDRESS_INVALID') return nameRule()
  if (reason === 'ENDPOINT_LIMIT_REACHED') {
    return t`An organization can have at most 10 names, in all its projects together. Remove one to add another.`
  }
  return rpcErrorMessage(err, t`Failed to add the address`)
}

const Way = ({
  on,
  title,
  example,
  obstacle,
  onPick,
  children,
}: {
  on: boolean
  title: ReactNode
  example: string
  // What it takes first. Until then it can be read, but not picked.
  obstacle?: ReactNode
  onPick: () => void
  children: ReactNode
}) => (
  <label
    className={cn(
      'flex gap-3 rounded-lg border p-3 transition-colors',
      on ? 'border-primary bg-primary/5' : 'border-border',
      !obstacle &&
        'cursor-pointer has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
      !obstacle && !on && 'hover:bg-muted/40',
    )}
  >
    <input
      type="radio"
      name="own-domain-way"
      checked={on}
      disabled={!!obstacle}
      onChange={onPick}
      className={cn(
        'mt-0.5 size-4 shrink-0 appearance-none rounded-full border border-muted-foreground/50 outline-none checked:border-5 checked:border-primary',
        obstacle && 'opacity-50',
      )}
    />
    <span className="min-w-0">
      <span className={cn('block text-sm font-medium', obstacle && 'text-muted-foreground')}>{title}</span>
      <span
        translate="no"
        className={cn('mt-0.5 block font-mono text-xs wrap-anywhere', obstacle && 'text-muted-foreground')}
      >
        {example}
      </span>
      <span className="mt-1.5 block text-xs text-muted-foreground">{children}</span>
      {obstacle && <span className="mt-1 block text-xs">{obstacle}</span>}
    </span>
  </label>
)

// Nobody but an admin sees the form, and an admin can get the plan.
const PlanNeeded = () => (
  <>
    <Trans>Comes with a paid plan.</Trans>
    {sentenceGap()}
    <ProjectLink
      href="/settings/billing"
      onClick={() => trackFeature({ featureId: 'billing.own_domain', featureName: 'Plans from own domain' })}
      className="whitespace-nowrap text-link underline-offset-4 hover:underline"
    >
      {t`View plans →`}
    </ProjectLink>
  </>
)

const Ways = ({
  kind,
  needsPlan,
  disabled,
  onPick,
}: {
  kind: Kind
  needsPlan: boolean
  disabled?: boolean
  onPick: (kind: Kind) => void
}) => (
  <fieldset disabled={disabled} className="grid min-w-0 gap-3 sm:grid-cols-2">
    <legend className="sr-only">
      <Trans>How to use your own domain</Trans>
    </legend>
    <Way
      on={kind === NAME}
      title={<Trans>A new name</Trans>}
      example={EXAMPLES[NAME]}
      obstacle={needsPlan && <PlanNeeded />}
      onPick={() => onPick(NAME)}
    >
      <Trans>You add one DNS record. Pug runs the rest.</Trans>
    </Way>
    <Way
      on={kind === PROXY}
      title={<Trans>A path on your site</Trans>}
      example={EXAMPLES[PROXY]}
      onPick={() => onPick(PROXY)}
    >
      <Trans>For a site that runs through Cloudflare. You run a small proxy there. The hardest to block.</Trans>
    </Way>
  </fieldset>
)

const Hint = ({ kind, hasNames }: { kind: Kind; hasNames: boolean }) => {
  if (kind === NAME) return <Trans>Pick a name you don't use yet.</Trans>
  if (hasNames) return <Trans>Pick a path your site doesn't use yet.</Trans>
  return <Trans>Your site has to run through Cloudflare. Pick a path it doesn't use yet.</Trans>
}

/** Holds the form's room with its own texts, unseen: how many lines they take depends on the language and the width. */
export const AddressFormSkeleton = ({ hasNames, needsPlan }: { hasNames: boolean; needsPlan: boolean }) => {
  const kind = hasNames && !needsPlan ? NAME : PROXY
  return (
    <>
      {hasNames && (
        <Skeleton className="mb-4 rounded-lg">
          <div className="invisible">
            <Ways kind={kind} needsPlan={needsPlan} onPick={() => {}} />
          </div>
        </Skeleton>
      )}
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-8 w-full max-w-xs" />
        <Skeleton className="h-8 w-16" />
      </div>
      <Skeleton className="mt-2 w-fit text-xs">
        <span className="invisible">
          <Hint kind={kind} hasNames={hasNames} />
        </span>
      </Skeleton>
    </>
  )
}

// Where events are to come in on the customer's domain. `onAdd` rejects with the server's refusal, which then stands
// below the field.
export const AddressForm = ({
  hasNames,
  needsPlan,
  isRunning,
  onAdd,
  onCancel,
}: {
  // Whether the server runs names too, so that there are two ways to pick from.
  hasNames: boolean
  // Whether the organization has to have a paid plan before it can add one.
  needsPlan: boolean
  // Whether a proxy is there already, so that nobody has to pick a path for it.
  isRunning: boolean
  onAdd: (address: string, kind: EndpointKind) => Promise<void>
  onCancel?: () => void
}) => {
  const [picked, setPicked] = useState<Kind | null>(null)
  const mayAddName = hasNames && !needsPlan
  const kind = mayAddName ? (picked ?? (isRunning ? PROXY : NAME)) : PROXY
  const { clearErrors, formState, handleSubmit, register, reset, setError } = useForm<AddressFormData>({
    resolver: zodResolver(addressSchema(kind)),
    defaultValues: { address: '' },
  })
  const { errors, isSubmitting } = formState

  const pick = (way: Kind) => {
    setPicked(way)
    clearErrors()
  }
  const add = async ({ address }: AddressFormData) => {
    try {
      await onAdd(address, kind)
      // It stays open while a proxy is missing.
      setPicked(null)
      reset()
    } catch (err) {
      setError('address', { message: refusalOf(err, kind) })
    }
  }

  return (
    <form onSubmit={handleSubmit(add)}>
      {hasNames && (
        <div className="mb-4">
          <Ways kind={kind} needsPlan={needsPlan} disabled={isSubmitting} onPick={pick} />
        </div>
      )}
      <Field data-invalid={!!errors.address}>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            // What is typed was meant for this way. A plan that comes meanwhile would turn the form to the other one.
            {...register('address', { onChange: () => setPicked(kind) })}
            placeholder={EXAMPLES[kind]}
            translate="no"
            aria-label={kind === NAME ? t`New name below your domain` : t`Address of your proxy`}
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
      {/* A proxy that runs has its path. */}
      {(kind === NAME || !isRunning) && (
        <p className="mt-2 text-xs text-muted-foreground">
          <Hint kind={kind} hasNames={hasNames} />
        </p>
      )}
    </form>
  )
}
