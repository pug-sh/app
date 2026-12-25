import type { JsonValue } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Copy, User } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import NoProject from '@/components/no-project'
import { OnwardLink } from '@/components/onward-link'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { traitChartHref } from '@/lib/open-in-insights'
import { useRouteParams } from '@/lib/route-params'
import { ensureFilterSchemaAtom, projectEventsAtom } from '../../../events/filter-schema.atoms'
import { profileFamilyAtom } from '../_data'

type Entry = { key: string; value: JsonValue; type: string; display: string }

const inferType = (v: JsonValue) => {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  return typeof v
}

const displayValue = (v: JsonValue) => {
  if (v === null) return 'null'
  if (typeof v === 'string') return v
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

const toEntries = (obj: Record<string, JsonValue> | undefined) => {
  if (!obj) return []
  return Object.entries(obj).map(([key, value]) => ({
    key,
    value,
    type: inferType(value),
    display: displayValue(value),
  }))
}

const ProfileProperties = () => {
  const { profileId } = useRouteParams<{ profileId: string }>()
  const project = useAtomValue(activeProjectAtom)
  if (!project) return <NoProject title={t`Profile`} icon={User} />
  if (!profileId) return null
  return <PropertiesBody profileId={profileId} />
}

const PropertiesBody = ({ profileId }: { profileId: string }) => {
  const profile = useAtomValue(profileFamilyAtom(profileId))
  // The project's events, for the one that a property's chart counts visitors by.
  const projectEvents = useAtomValue(projectEventsAtom)
  const readEvents = useSetAtom(ensureFilterSchemaAtom)
  useEffect(() => void readEvents(), [readEvents])

  const { custom, system, total } = useMemo(() => {
    const all = toEntries(profile?.properties as Record<string, JsonValue> | undefined)
    return {
      custom: all.filter(e => !e.key.startsWith('$')).sort((a, b) => a.key.localeCompare(b.key)),
      system: all.filter(e => e.key.startsWith('$')).sort((a, b) => a.key.localeCompare(b.key)),
      total: all.length,
    }
  }, [profile?.properties])

  if (total === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        <Trans>No properties identified for this profile yet.</Trans>
      </p>
    )
  }

  return (
    <div className="space-y-6">
      {custom.length > 0 && (
        <PropertiesSection title={t`Custom traits`} entries={custom} projectEvents={projectEvents} />
      )}
      {system.length > 0 && (
        <PropertiesSection title={t`System traits`} entries={system} projectEvents={projectEvents} />
      )}
    </div>
  )
}

const PropertiesSection = ({
  title,
  entries,
  projectEvents,
}: {
  title: string
  entries: Entry[]
  projectEvents: EventNameMeta[] | null
}) => (
  <section>
    <div className="flex items-center gap-2 mb-2">
      <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{title}</span>
      <div className="flex-1 h-px bg-border" />
      <span className="text-xs text-muted-foreground">{entries.length}</span>
    </div>
    {/* <main> clips sideways overflow, so a long key scrolls in here. */}
    <div className="overflow-x-auto">
      <table className="w-full">
        <tbody>
          {entries.map(e => (
            <tr key={e.key} className="group border-b border-border/50 transition-colors hover:bg-muted/40">
              <td className="py-2 pr-6 align-baseline whitespace-nowrap leading-5">
                <span translate="no" className="font-mono text-xs">
                  {e.key}
                </span>
              </td>
              <td className="py-2 pr-6 align-baseline whitespace-nowrap leading-5">
                <span translate="no" className="text-xs text-muted-foreground uppercase tracking-wider">
                  {e.type}
                </span>
              </td>
              <td className="py-2 pr-4 align-baseline w-full leading-5">
                {/* minmax(0, …): a long value truncates instead of widening the table. */}
                <div className="grid min-w-48 grid-cols-[minmax(0,max-content)_auto_1fr] items-baseline gap-2">
                  <span translate="no" className="truncate text-xs" title={e.display}>
                    {e.display}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard.writeText(e.display)}
                    className="opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100 print:hidden text-muted-foreground hover:text-foreground"
                    aria-label={t`Copy`}
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                  <OnwardLink
                    href={traitChartHref(e, projectEvents)}
                    onClick={() =>
                      trackFeature({ featureId: 'profile.chart_property', featureName: "Chart a person's property" })
                    }
                    className="h-auto justify-self-start whitespace-nowrap opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100 print:hidden"
                  >
                    <Trans context="where there is little room">Chart it</Trans>
                  </OnwardLink>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </section>
)

export default ProfileProperties
