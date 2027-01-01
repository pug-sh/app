import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { ArrowDown, ArrowUp, ChevronRight, Plus } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { PropertySource, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useLacksVisits } from '@/hooks/use-lacks-visits'
import { i18n } from '@/lib/language'
import { cn } from '@/lib/utils'
import { type ActiveFilter, createFilter, FILTER_OPERATORS } from './filter-model'
import { getAllowedOperators, getPropertyMeta, matchesWithoutProfile } from './filter-operators'
import { numberHint, rangeHint, rangeInvalidBounds } from './filter-validation'
import { useSuggestions } from './hooks'
import { DisabledAddChip, PropertyPickerList } from './pickers'
import {
  type FilterBuilderSort,
  type SortActivityOption,
  type SortDirection,
  type SortTarget,
  sortDirections,
  sortOffer,
  sortValueKind,
} from './sort-options'
import { mergeUniqueValues } from './utils'
import { ApplyFooter, BetweenValueEditor, MultiValueEditor, SingleValueEditor } from './value-editors'
import { filterSubject, picksVisits, visitFiltersOf, visitGroupName } from './visit-filters'

type BuilderStep = 'property' | 'operator' | 'value'

type ValueMode = 'property' | 'userId'

// What the breadcrumb names once something is picked: the group it came from, then the pick.
const breadcrumbParts = (
  activity: SortActivityOption | null,
  valueMode: ValueMode,
  prop: string,
  source: PropertySource,
) => {
  if (activity) return { group: t`Activity`, pick: activity.label, mono: false }
  if (valueMode === 'userId') return { group: t`Identity`, pick: t`User ID`, mono: false }
  if (picksVisits({ source })) {
    return { group: visitGroupName(), pick: filterSubject({ property: prop, source }), mono: false }
  }
  return { group: t`Property`, pick: prop, mono: true }
}

// What a sort option on the operator step would sort by, if the page offers one for this pick.
const sortTargetFor = (
  sort: FilterBuilderSort | undefined,
  activity: SortActivityOption | null,
  prop: string,
  source: PropertySource,
): SortTarget | null => {
  if (!sort) return null
  if (activity) return { kind: 'activity', id: activity.id }
  if (prop && sort.canSortProperty(prop, source)) return { kind: 'property', property: prop, source }
  return null
}

export const FilterBuilder = ({
  schema,
  schemaError,
  onAdd,
  onOpen,
  kindFilter,
  onUserIdSet,
  sort,
  disabled,
  withProfile = true,
  visitsOf,
}: {
  schema: GetFilterSchemaResponse | null
  schemaError: string | null
  onAdd: (filter: ActiveFilter) => void
  onOpen?: () => void
  kindFilter?: string
  onUserIdSet?: (id: string) => void
  // Opt-in: an Activity group after the properties, and sort options under a property's operators.
  sort?: FilterBuilderSort
  // Set once the filters it adds to are full: it turns faint, or stays open for its sorts and User ID.
  disabled?: { reason: string }
  // Whether it also offers what the project knows about people.
  withProfile?: boolean
  // What the whole project sends. With it, it also offers the visits by what they began or ended with, which only filters
  // on a whole chart can be about.
  visitsOf?: GetFilterSchemaResponse | null
}) => {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<BuilderStep>('property')
  const [valueMode, setValueMode] = useState<ValueMode>('property')
  const [prop, setProp] = useState('')
  const [propSource, setPropSource] = useState(PropertySource.UNSPECIFIED)
  const [activity, setActivity] = useState<SortActivityOption | null>(null)
  const [op, setOp] = useState(FilterOperator.EQUALS)
  const [val, setVal] = useState('')
  const [vals, setVals] = useState<string[]>([])

  const opMeta = FILTER_OPERATORS.find(o => o.value === op)
  const rangeError = opMeta?.arity === 'range' ? rangeHint(op, vals[0] ?? '', vals[1] ?? '') : undefined
  const rangeInvalid = rangeError ? rangeInvalidBounds(op, vals[0] ?? '', vals[1] ?? '') : undefined
  const valueError = valueMode === 'property' && opMeta?.arity === undefined ? numberHint(op, val) : undefined
  const propertyMeta = useMemo(() => getPropertyMeta(schema, prop, propSource), [schema, prop, propSource])
  // What a visit began or ended with is text. The schema is that of the chosen events, which may have no such property.
  const valueType = picksVisits({ source: propSource }) ? PropertyValueType.STRING : propertyMeta?.valueType
  const allowedOperators = useMemo(() => getAllowedOperators(valueType), [valueType])
  const operatorOptions = useMemo(
    () => (allowedOperators ? FILTER_OPERATORS.filter(o => allowedOperators.has(o.value)) : FILTER_OPERATORS),
    [allowedOperators],
  )
  const visits = visitFiltersOf(visitsOf)
  const lacksVisits = useLacksVisits(open && visits.length > 0)
  const sortTarget = sortTargetFor(sort, activity, prop, propSource)
  const sortDisabledReason =
    sortTarget?.kind === 'property'
      ? (sort?.sortDisabledReason?.(sortTarget.property, sortTarget.source) ?? null)
      : null
  const sortReasonId = useId()
  const sortKind = activity ? activity.valueKind : sortValueKind(propertyMeta?.valueType)
  const crumb = breadcrumbParts(activity, valueMode, prop, propSource)
  const { suggestions, loaded, error } = useSuggestions(
    step === 'value' && valueMode === 'property' ? prop : '',
    propSource,
    kindFilter,
  )

  const reset = () => {
    setStep('property')
    setValueMode('property')
    setProp('')
    setPropSource(PropertySource.UNSPECIFIED)
    setActivity(null)
    setOp(FilterOperator.EQUALS)
    setVal('')
    setVals([])
  }

  const pickProperty = (key: string, source: PropertySource) => {
    setProp(key)
    setPropSource(source)
    setStep('operator')
  }

  const pickActivity = (option: SortActivityOption) => {
    setActivity(option)
    setStep('operator')
  }

  const pickSort = (direction: SortDirection) => {
    if (!sort || !sortTarget || sortDisabledReason) return
    sort.onSort(sortTarget, direction)
    setOpen(false)
    reset()
  }

  const pickUserId = () => {
    setValueMode('userId')
    setVal('')
    setStep('value')
  }

  const pickOperator = (operator: FilterOperator) => {
    setOp(operator)
    const meta = FILTER_OPERATORS.find(o => o.value === operator)
    if (meta?.arity === 'none') {
      onAdd(createFilter(prop, propSource, operator))
      setOpen(false)
      reset()
    } else {
      setVal('')
      setVals([])
      setStep('value')
    }
  }

  const commitFilter = () => {
    if (valueMode === 'userId') {
      const v = val.trim()
      if (!v) return
      onUserIdSet?.(v)
      setOpen(false)
      reset()
      return
    }
    if (opMeta?.arity === 'range') {
      const [min, max] = vals
      if (!min?.trim() || !max?.trim() || rangeError) return
      onAdd(createFilter(prop, propSource, op, [min.trim(), max.trim()]))
    } else if (opMeta?.arity === 'list') {
      if (vals.length === 0) return
      onAdd(createFilter(prop, propSource, op, vals))
    } else {
      if (!val.trim() || valueError) return
      onAdd(createFilter(prop, propSource, op, val.trim()))
    }
    setOpen(false)
    reset()
  }

  const toggleVal = (v: string) => {
    setVals(prev => (prev.includes(v) ? prev.filter(x => x !== v) : [...prev, v]))
  }

  const addMultiValues = (values: string[]) => setVals(prev => mergeUniqueValues(prev, values))

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) onOpen?.()
    else reset()
  }

  // Only a page that lists activity sorts gets the group: a heading over nothing reads as a list that failed.
  const activityOptions = sort?.activity.length ? sort.activity : undefined
  const activityGroup = activityOptions && {
    heading: t`Activity`,
    items: activityOptions.map(option => ({ label: option.label, onSelect: () => pickActivity(option) })),
  }

  const leadingGroups = []
  if (visits.length > 0 && !lacksVisits) {
    const items = visits.map(({ property, source }) => ({
      label: filterSubject({ property, source }),
      onSelect: () => pickProperty(property, source),
    }))
    leadingGroups.push({ heading: visitGroupName(), items })
  }
  if (onUserIdSet) {
    leadingGroups.push({ heading: t`Identity`, items: [{ label: t`User ID`, onSelect: pickUserId }] })
  }

  const breadcrumb = (
    <div className="flex items-center gap-1 px-3 pt-2 pb-1 text-xs text-muted-foreground">
      {step !== 'property' && (
        <>
          <button
            type="button"
            onClick={() => {
              setStep('property')
              setValueMode('property')
              setProp('')
              setActivity(null)
              setOp(FilterOperator.EQUALS)
            }}
            className="hover:text-foreground"
          >
            {crumb.group}
          </button>
          <ChevronRight className="w-2.5 h-2.5" />
          <span
            translate={crumb.mono ? 'no' : undefined}
            className={crumb.mono ? 'font-mono text-foreground' : 'text-foreground'}
          >
            {crumb.pick}
          </span>
        </>
      )}
      {step === 'value' && valueMode === 'property' && (
        <>
          <ChevronRight className="w-2.5 h-2.5" />
          <button type="button" onClick={() => setStep('operator')} className="hover:text-foreground">
            {opMeta && i18n._(opMeta.label)}
          </button>
        </>
      )}
    </div>
  )

  // A full list takes no filter. Where + Filter also sorts or picks the user, neither of which adds one, it stays open
  // for those, with the limit in place of the filter operators.
  if (disabled && !sort && !onUserIdSet) return <DisabledAddChip label={t`Filter`} reason={disabled.reason} />

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        className={cn(
          'inline-flex items-center gap-1 border border-dashed border-border rounded-md px-2 h-7 text-xs',
          'text-muted-foreground hover:text-foreground hover:border-foreground/20 transition-colors',
          open && 'border-foreground/20 text-foreground',
        )}
      >
        <Plus className="w-3 h-3" />
        <Trans>Filter</Trans>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        {step !== 'property' && breadcrumb}

        {step === 'property' && (
          <PropertyPickerList
            schema={schema}
            schemaError={schemaError}
            placeholder={t`Filter by property...`}
            mode={{ kind: 'pick' }}
            onSelect={(name, source) => pickProperty(name, source)}
            leadingGroups={leadingGroups}
            trailingGroup={activityGroup}
            withProfile={withProfile}
          />
        )}

        {step === 'operator' && !activity && disabled && (
          <p className="px-3 py-2 text-xs text-muted-foreground">{disabled.reason}</p>
        )}
        {step === 'operator' && !activity && !disabled && (
          <div className="max-h-72 overflow-auto p-1">
            {operatorOptions.map(o => (
              <button
                key={o.value}
                type="button"
                onClick={() => pickOperator(o.value)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted/50"
              >
                <span className="inline-flex h-4 w-5 shrink-0 items-center justify-center font-mono text-xs text-muted-foreground">
                  {o.symbol}
                </span>
                <span>{i18n._(o.label)}</span>
                {matchesWithoutProfile(propSource, o.value) && (
                  <span className="ml-auto text-muted-foreground">
                    <Trans>or no profile</Trans>
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        {/* Below the operators' scroll box, not in it: a number or date property lists twelve operators, more
            than the box shows, and the sorts would scroll out of sight. */}
        {step === 'operator' && sortTarget && (
          <>
            {!activity && <div role="separator" className="h-px bg-border" />}
            <div className="p-1">
              {sortDirections(sortKind).map(direction => {
                const Arrow = direction === 'desc' ? ArrowDown : ArrowUp
                return (
                  // aria-disabled, not disabled, as OptionChip does: a greyed sort stays reachable and names its reason.
                  <button
                    key={direction}
                    type="button"
                    aria-disabled={sortDisabledReason !== null}
                    aria-describedby={sortDisabledReason ? sortReasonId : undefined}
                    onClick={() => pickSort(direction)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs',
                      sortDisabledReason ? 'cursor-not-allowed text-faint' : 'hover:bg-muted/50',
                    )}
                  >
                    <span
                      className={cn(
                        'inline-flex h-4 w-5 shrink-0 items-center justify-center',
                        !sortDisabledReason && 'text-muted-foreground',
                      )}
                    >
                      <Arrow className="w-3 h-3" />
                    </span>
                    <span>{sortOffer(sortKind, direction)}</span>
                  </button>
                )
              })}
              {sortDisabledReason && (
                <p id={sortReasonId} className="px-2 pt-0.5 pb-1 text-xs text-muted-foreground">
                  {sortDisabledReason}
                </p>
              )}
            </div>
          </>
        )}

        {step === 'value' && valueMode === 'userId' && (
          <SingleValueEditor
            property=""
            value={val}
            onChange={setVal}
            onCommit={commitFilter}
            suggestions={[]}
            loaded={true}
            error={false}
            footer={<ApplyFooter onClick={commitFilter} disabled={!val.trim()} />}
          />
        )}

        {step === 'value' && valueMode === 'property' && opMeta?.arity === 'range' && (
          <BetweenValueEditor
            min={vals[0] ?? ''}
            max={vals[1] ?? ''}
            onMinChange={v => setVals(prev => [v, prev[1] ?? ''])}
            onMaxChange={v => setVals(prev => [prev[0] ?? '', v])}
            onCommit={commitFilter}
            hint={rangeError}
            invalid={rangeInvalid}
            footer={
              <ApplyFooter
                onClick={commitFilter}
                disabled={!vals[0]?.trim() || !vals[1]?.trim() || rangeError !== undefined}
              />
            }
          />
        )}

        {step === 'value' && valueMode === 'property' && opMeta?.arity === 'list' && (
          <MultiValueEditor
            property={prop}
            values={vals}
            onAdd={addMultiValues}
            onRemove={v => setVals(prev => prev.filter(x => x !== v))}
            onToggle={toggleVal}
            suggestions={suggestions}
            loaded={loaded}
            error={error}
            footer={<ApplyFooter onClick={commitFilter} disabled={vals.length === 0} />}
          />
        )}

        {step === 'value' && valueMode === 'property' && opMeta?.arity === undefined && (
          <SingleValueEditor
            property={prop}
            value={val}
            onChange={setVal}
            onCommit={commitFilter}
            suggestions={suggestions}
            loaded={loaded}
            error={error}
            hint={valueError}
            footer={<ApplyFooter onClick={commitFilter} disabled={!val.trim() || valueError !== undefined} />}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}
