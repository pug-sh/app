import type { JsonObject } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { atom, useAtomValue } from 'jotai'
import { unwrap } from 'jotai/utils'
import { atomFamily } from 'jotai-family'
import { Flag } from 'lucide-react'
import type { RecordingSummary } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { LocationLabel } from '@/components/country-flag'
import HoverSwap from '@/components/hover-swap'
import { BrowserLabel, DeviceLabel, OsLabel } from '@/components/platform-label'
import ProjectLink from '@/components/project-link'
import { formatRelative } from '@/hooks/use-relative-time'
import { botOf, deviceModelOf, platformOf } from '@/lib/auto-properties'
import { formatDuration, replayClock } from '@/lib/duration'
import { structGet } from '@/lib/struct'
import { formatDateTime } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { HeaderAvatar, IdChip, Meta, Stat, TextPlaceholder } from '../../profiles/_header'
import { resolveIdentity } from '../../profiles/_identity'
import { profileFamilyAtom } from '../../profiles/[profileId]/_data'
import { pathOf } from '../path-of'

// Undefined while they are looked up. A replay plays without their name, so a failed lookup is no more than that.
const personFamilyAtom = atomFamily((distinctId: string) =>
  unwrap(
    atom(async get => {
      try {
        return await get(profileFamilyAtom(distinctId))
      } catch (err) {
        console.error("Looking up a replay's person failed; showing their id:", err)
        return null
      }
    }),
  ),
)
const nobodyAtom = atom(null)

// A goal that the visit reached, and where in the replay.
export type Moment = { id: string; name: string; page: number; at: number }

// Looks like the person's own page, which it leads to.
export const ReplayHeader = ({
  sessionId,
  summary,
  visit,
  made,
  goals,
  onGoal,
}: {
  sessionId: string
  // Its entry in the list, which says whose it is. Undefined until that is known and null where it can't be, as is made.
  summary: RecordingSummary | null | undefined
  visit: { startedAt: Date; length: number; firstUrl: string } | undefined
  // What the visit's first event was made with, and where.
  made: JsonObject | null | undefined
  goals: Moment[]
  onGoal: (goal: Moment) => void
}) => {
  const distinctId = summary?.distinctId
  const profile = useAtomValue(distinctId ? personFamilyAtom(distinctId) : nobodyAtom)
  const identity =
    distinctId && profile !== undefined ? resolveIdentity(profile ?? { id: distinctId, externalId: '' }) : undefined
  const person = distinctId && `/profiles/${encodeURIComponent(distinctId)}`
  const otherId = [identity?.email, distinctId].find(id => id && id !== identity?.name)
  const shortId = sessionId.slice(0, 8)
  const entry = visit && pathOf(visit.firstUrl)
  const auto = made ?? undefined

  let name = <TextPlaceholder line="h-7" block="h-5 w-40" />
  if (summary === null) name = <h1 className="text-xl">{t`Replay`}</h1>
  else if (identity && person)
    name = (
      <h1 translate="no" className={cn('truncate text-xl', identity.isFallback && 'font-mono')}>
        <ProjectLink href={person} className="hover:text-link">
          {identity.name}
        </ProjectLink>
      </h1>
    )

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 grow basis-[15rem] items-start gap-3">
          {summary !== null && <HeaderAvatar identity={identity} bot={summary?.bot} />}
          <div className="min-w-0 space-y-1">
            {name}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <IdChip label={t`session`} value={sessionId}>
                {person ? (
                  <ProjectLink
                    href={`${person}/sessions/${encodeURIComponent(sessionId)}/journey`}
                    className="text-link hover:underline underline-offset-4"
                  >
                    {shortId}
                  </ProjectLink>
                ) : (
                  shortId
                )}
              </IdChip>
              {identity && otherId && <IdChip value={otherId} />}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 gap-8">
          <Stat label={t`Duration`} value={visit && formatDuration(visit.length)} />
          {summary !== null && <Stat label={t`Pages`} value={summary?.pageCount} />}
        </div>
      </div>
      {/* With room for the lines that the goals can need, since they come last. */}
      <div className="flex min-h-14 flex-wrap content-start gap-x-5 gap-y-1 text-xs text-muted-foreground sm:min-h-9 xl:min-h-4">
        {visit ? (
          <>
            <Meta label={t({ message: 'Started', context: 'when a session began' })}>
              <HoverSwap primary={formatDateTime(visit.startedAt)} secondary={formatRelative(visit.startedAt)} />
            </Meta>
            {entry && (
              <Meta label={t`Entry`}>
                <span translate="no" title={visit.firstUrl} className="max-w-60 truncate">
                  {entry}
                </span>
              </Meta>
            )}
          </>
        ) : (
          <>
            <TextPlaceholder block="h-3 w-32" />
            <TextPlaceholder block="h-3 w-16" />
          </>
        )}
        {made === undefined && (
          <>
            <TextPlaceholder block="h-3 w-24" />
            <TextPlaceholder block="h-3 w-20" />
            <TextPlaceholder block="h-3 w-24" />
          </>
        )}
        <BrowserLabel
          browser={structGet(auto, '$browser')}
          browserVersion={structGet(auto, '$browserVersion')}
          platform={platformOf(auto)}
          bot={botOf(auto)}
          iconSize={14}
          fallback={null}
        />
        <OsLabel os={structGet(auto, '$os')} osVersion={structGet(auto, '$osVersion')} iconSize={14} fallback={null} />
        <DeviceLabel device={deviceModelOf(auto)} iconSize={14} fallback={null} />
        <LocationLabel
          city={structGet(auto, '$city')}
          region={structGet(auto, '$region')}
          country={structGet(auto, '$country')}
        />
        {goals.map(goal => {
          const [what, when] = [goal.name, replayClock(goal.at)]
          return (
            <button
              key={goal.id}
              type="button"
              translate="no"
              aria-label={t`${what}, ${when}`}
              className="flex min-w-0 items-center gap-1 text-link hover:underline underline-offset-4"
              onClick={() => onGoal(goal)}
            >
              <Flag className="size-3 shrink-0" />
              <span className="truncate">{what}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
