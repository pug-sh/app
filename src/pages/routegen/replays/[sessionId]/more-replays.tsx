import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { recordingsRPCAtom } from '@/api/rpc'
import ProjectLink from '@/components/project-link'
import SectionHeader from '@/components/section-header'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { useNow } from '@/hooks/use-relative-time'
import { ReplayRow } from '../replay-row'
import { watchedAtom } from '../watched.atoms'

const MOST_SHOWN = 5

// The SDK can start a new session with each page load, so what one person did in one go can be many replays.
export const MoreReplays = ({ sessionId, distinctId }: { sessionId: string; distinctId: string }) => {
  const recordingsRPC = useAtomValue(recordingsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const watched = useAtomValue(watchedAtom)
  const now = useNow()
  const { data } = useDebouncedQuery(
    stringifyQueryKey({ of: distinctId }),
    signal =>
      recordingsRPC.listRecordings(
        { filter: { distinctId, includeBots: true }, pageSize: MOST_SHOWN + 1 },
        { headers, signal },
      ),
    { debounceMs: 0 },
  )
  const others = data?.recordings.filter(replay => replay.sessionId !== sessionId).slice(0, MOST_SHOWN)
  if (!others?.length) return null
  return (
    <section className="@container xl:col-span-full">
      <SectionHeader
        title={t`More replays of this visitor`}
        count={
          <ProjectLink
            href={`/replays?user=${encodeURIComponent(distinctId)}`}
            className="whitespace-nowrap text-link hover:underline underline-offset-4"
          >
            <Trans>See all</Trans>
          </ProjectLink>
        }
      />
      <ul className="divide-y divide-border/50">
        {others.map(replay => (
          <li key={replay.sessionId}>
            <ReplayRow replay={replay} watched={watched[replay.sessionId] ?? 0} now={now} ofOne />
          </li>
        ))}
      </ul>
    </section>
  )
}
