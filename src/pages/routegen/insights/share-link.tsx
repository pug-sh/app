import { Code, ConnectError } from '@connectrpc/connect'
import { zodResolver } from '@hookform/resolvers/zod'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Calendar, Check, Link } from 'lucide-react'
import { useId, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import type { VisualizationOptions } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { InsightShare } from '@/api/genproto/dashboard/insightshares/v1/insightshares_pb'
import type { Granularity, InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import BusyLabel from '@/components/busy-label'
import type { TimeRange } from '@/components/date-range-picker'
import PasswordInput from '@/components/password-input'
import ProjectLink from '@/components/project-link'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { fmtChipRange, pickedRangeIn } from '@/lib/date-presets'
import { sentenceGap } from '@/lib/intl'
import { alwaysRange, rollingRange } from '@/lib/rolling-range'
import { toastRPCError } from '@/lib/rpc-error'
import { toProtoTimeRange } from '@/lib/timestamp'
import { dashboardName } from '../dashboards/dashboard.atoms'
import { linkPassword } from '../dashboards/link-password'
import { sharedPageUrl } from '../dashboards/share-mark'
import { createSharedChartAtom, type SharedChartChange, updateSharedChartAtom } from '../dashboards/shared-charts.atoms'
import { isDashboardView, tileViewModeFor } from '../dashboards/tile-settings'
import type { ViewMode } from './constants'
import { formulaError, readsHiddenRow } from './formula-state'
import { listsPeople } from './top-k'

const schema = () => z.object({ password: z.literal('').or(linkPassword()), allowDateChanges: z.boolean() })

// A title has to be one line, which an event's name in it need not be.
const linkTitle = (title: string) => dashboardName(title.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim())

/** Why a chart can't have a link. The server refuses these too, but only once the link is asked for. */
const blockedReason = (spec: InsightQuerySpec, viewMode: ViewMode) => {
  if (!isDashboardView(viewMode)) return t`A link can't show this view yet.`
  if (listsPeople(spec)) return t`This chart lists people, so it can't have a link.`
  const error = formulaError(spec)
  if (error) return t`Fix the formula first. ${error}`
  if (!readsHiddenRow(spec)) return undefined
  return t`A formula here uses hidden lines, and a link would send their numbers along. Show the lines first, or remove the formula.`
}

/** Makes a link to the chart and copies it. Its page has the chart with the numbers of the day, and nothing else. */
export const ShareLink = ({
  title,
  spec,
  viewMode,
  viewReason,
  visualization,
  granularity,
  range,
}: {
  title: string
  spec: InsightQuerySpec
  viewMode: ViewMode
  // Why no link can show the page's view.
  viewReason?: string
  visualization?: VisualizationOptions
  granularity: Granularity
  range: TimeRange
}) => {
  const id = useId()
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const createLink = useSetAtom(createSharedChartAtom)
  const updateLink = useSetAtom(updateSharedChartAtom)
  const { copied, copy } = useCopyToClipboard()
  const form = useForm({ resolver: zodResolver(schema()), defaultValues: { password: '', allowDateChanges: false } })
  const { errors, isSubmitting } = form.formState
  const { password = '', allowDateChanges = false } = useWatch({ control: form.control })
  // The link that this box has made, and what it was last given.
  const [made, setMade] = useState<{ link: InsightShare; given: Required<SharedChartChange> } | null>(null)

  const wanted = { displayName: linkTitle(title), password, allowDateChanges }
  const isChanged =
    !!made &&
    (made.given.displayName !== wanted.displayName ||
      made.given.password !== password ||
      made.given.allowDateChanges !== allowDateChanges)

  const blocked = viewReason ?? blockedReason(spec, viewMode)
  if (blocked || !isDashboardView(viewMode)) return <p className="text-xs text-muted-foreground">{blocked}</p>

  const rolling = rollingRange(range.label)
  // The link's page and the list name the project's days, so days that were picked go out as those.
  const dates = pickedRangeIn(range, timeZone)
  const save = async (given: Required<SharedChartChange>) => {
    let link = made?.link
    if (!link) {
      link = await createLink({
        ...given,
        insight: { spec },
        viewMode: tileViewModeFor(spec.insightType, viewMode),
        visualization,
        granularity,
        dates: rolling
          ? { case: 'rollingRange', value: rolling }
          : { case: 'timeRange', value: toProtoTimeRange(dates) ?? {} },
      })
    } else if (isChanged) {
      link = await updateLink({
        id: link.id,
        displayName: given.displayName === made?.given.displayName ? undefined : given.displayName,
        password: given.password === made?.given.password ? undefined : given.password,
        allowDateChanges: given.allowDateChanges === made?.given.allowDateChanges ? undefined : given.allowDateChanges,
      })
    }
    setMade({ link, given })
    return sharedPageUrl(link.shareId)
  }

  const share = async (typed: { password: string; allowDateChanges: boolean }) => {
    try {
      await copy(save({ displayName: wanted.displayName, ...typed }), 'shared_chart')
    } catch (err) {
      const code = err instanceof ConnectError ? err.code : undefined
      // Somebody deleted it, so the next press makes another.
      if (code === Code.NotFound) setMade(null)
      const isTooOld = code === Code.Unimplemented
      toastRPCError(err, isTooOld ? t`This server can't make links to charts yet.` : t`Couldn't save the link`)
    }
  }

  const isCopied = copied && !!made && !isChanged
  const buttonLabel = () => {
    if (isChanged) return t`Save and copy link`
    return isCopied ? t`Link copied` : t`Copy link`
  }

  return (
    <form onSubmit={form.handleSubmit(share)} className="space-y-2.5">
      <Field data-invalid={!!errors.password} className="gap-1">
        <FieldLabel htmlFor={`${id}-password`} className="text-xs text-muted-foreground">
          <Trans>Password (optional)</Trans>
        </FieldLabel>
        <PasswordInput
          {...form.register('password')}
          id={`${id}-password`}
          savedAs={wanted.displayName}
          autoComplete="new-password"
          aria-invalid={!!errors.password}
          readOnly={isSubmitting}
          className="h-8"
        />
        {errors.password && <FieldError errors={[errors.password]} className="text-xs" />}
      </Field>

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Calendar className="size-3.5 shrink-0" aria-hidden />
        {rolling ? alwaysRange(rolling) : fmtChipRange(dates, timeZone)}
      </p>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={`${id}-dates`}>
            <Trans>Let others change the dates</Trans>
          </label>
          <Controller
            control={form.control}
            name="allowDateChanges"
            render={({ field }) => (
              <Switch
                id={`${id}-dates`}
                checked={field.value}
                onCheckedChange={field.onChange}
                disabled={isSubmitting}
              />
            )}
          />
        </div>
        {allowDateChanges && (
          <p className="text-xs text-muted-foreground">
            <Trans>They can then see this chart on any dates, back to your first day.</Trans>
          </p>
        )}
      </div>

      {made && (
        <Input
          value={sharedPageUrl(made.link.shareId)}
          readOnly
          onFocus={event => event.target.select()}
          aria-label={t`Link`}
          className="h-8 font-mono text-xs"
        />
      )}
      <Button
        type="submit"
        size="sm"
        disabled={isSubmitting}
        focusableWhenDisabled
        className="w-full aria-disabled:opacity-50"
      >
        <BusyLabel busy={isSubmitting}>
          <span className="flex items-center gap-1.5">
            {isCopied ? <Check className="size-4" /> : <Link className="size-4" />}
            <span>{buttonLabel()}</span>
          </span>
        </BusyLabel>
      </Button>

      <p className="text-xs text-muted-foreground">
        <span>
          {password
            ? t`Anyone with the link and the password can see this chart.`
            : t`Anyone with the link can see this chart.`}
        </span>
        {made && (
          <span>
            {sentenceGap()}
            <Trans>
              Change or delete it later under{' '}
              <ProjectLink href="/dashboards" className="text-link underline-offset-4 hover:underline">
                Dashboards
              </ProjectLink>
              .
            </Trans>
          </span>
        )}
      </p>
    </form>
  )
}
