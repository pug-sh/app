import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { ContactRound } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { CONSENT_DOCS_URL, CookielessNote } from '@/components/cookieless-note'
import ProjectLink from '@/components/project-link'
import { defaultRange } from '@/lib/date-presets'
import { autoGranularity } from '@/lib/granularity'
import { buildTrafficStatQuery, type NavEvent, resolveNavEvent } from '../overview/traffic-queries'
import { useTrafficQuery } from '../overview/use-traffic-query'

// What the Profiles page says about visitors who haven't accepted tracking. Their visits are cookieless
// and never become profiles, and the page may count them but never list them: one by one they could be
// singled out, which is what cookieless mode exists to prevent. The count shows only on an empty,
// unfiltered list, the one place it is provably theirs. Under the SDK's consent-first setup, a list with
// profiles also has cookieless visits from people who accepted later, so it gets a note without a number, and
// so does one that filters leave empty.

const LINK_CLASS = 'text-link hover:underline underline-offset-4'

const EmptyFrame = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
    <ContactRound className="w-10 h-10 mb-4 opacity-15" />
    <p className="text-sm font-medium mb-1">{title}</p>
    {children}
  </div>
)

const NoProfilesYet = () => (
  <EmptyFrame title={t`No profiles yet`}>
    <p className="text-xs">
      <Trans>Profiles appear here once visitors who've accepted tracking send events.</Trans>
    </p>
  </EmptyFrame>
)

// Mounted only on an empty, unfiltered list. There, every session Overview counts is a cookieless one:
// session metrics leave bots out, and a consented visit from anyone else leaves a listed person.
const CookielessCount = ({ nav }: { nav: NavEvent }) => {
  // The date pickers' Last 30 days, fixed for the mount so the count and the Overview link share one
  // window. A refresh asks again by remounting this: it reads the schema again, and clears it meanwhile.
  const [range] = useState(defaultRange)
  // Overview's Sessions tile request, unchanged, so in Traffic mode the tile shows this number.
  const query = useMemo(() => buildTrafficStatQuery(nav.name, 'sessions', InsightType.SEGMENTATION), [nav.name])
  const { result, answered, error, loading } = useTrafficQuery(
    query,
    range,
    autoGranularity(range),
    'profiles-cookieless-sessions',
  )

  // Not `loading` alone: the hook's first render reports neither loading nor data, and reading that as
  // an answer would draw the generic state for a commit before the count.
  if (error === null && (answered === undefined || loading)) return <EmptyFrame title={t`No profiles yet`} />

  const total = result.case === 'segmentation' ? result.value.total : 0
  if (error !== null || total <= 0) return <NoProfilesYet />

  const overview = new URLSearchParams({
    tf: String(range.from.getTime()),
    tt: String(range.to.getTime()),
    stat: 'sessions',
  })
  return (
    <EmptyFrame title={t`No profiles yet`}>
      <p className="max-w-sm text-center text-xs">
        {plural(total, {
          one: "# visit in the last 30 days, all from visitors who haven't accepted tracking, so none of them have a profile.",
          other:
            "# visits in the last 30 days, all from visitors who haven't accepted tracking, so none of them have a profile.",
        })}
      </p>
      <div className="mt-2 flex items-center gap-2 text-xs">
        <ProjectLink href={`/overview?${overview}`} className={LINK_CLASS}>
          <Trans>See their traffic in Overview</Trans>
        </ProjectLink>
        <span aria-hidden>·</span>
        <a href={CONSENT_DOCS_URL} target="_blank" rel="noreferrer" className={LINK_CLASS}>
          <Trans>How consent works</Trans>
        </a>
      </div>
    </EmptyFrame>
  )
}

export const ProfilesEmptyState = ({
  filtered,
  note,
  schema,
  schemaFailed,
}: {
  filtered: boolean
  // What a filtered list says of whom it can't have, if it knows more than that some may be missing.
  note?: ReactNode
  schema: GetFilterSchemaResponse | null
  schemaFailed: boolean
}) => {
  if (filtered) {
    return <EmptyFrame title={t`No profiles match these filters`}>{note ?? <CookielessNote />}</EmptyFrame>
  }
  if (schemaFailed) return <NoProfilesYet />
  // The count needs the schema's navigation event, and the generic state now could be swapped for the
  // count a moment later.
  if (!schema) return <EmptyFrame title={t`No profiles yet`} />

  const nav = resolveNavEvent(schema.events)
  if (!nav) return <NoProfilesYet />
  return <CookielessCount nav={nav} />
}
