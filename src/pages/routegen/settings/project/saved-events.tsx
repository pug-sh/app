import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { Pencil, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { Can, useCan } from '@/auth/can'
import { SavedMark } from '@/components/event-filters/pickers'
import { SavedEventForm } from '@/components/event-filters/saved-event-form'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import { SkeletonRows } from '@/components/skeleton-rows'
import { Button } from '@/components/ui/button'
import { deleteSavedEventAtom, loadSavedEventsAtom, MAX_SAVED_EVENTS, savedEventsAtom } from '@/data/saved-events.atoms'
import { useUnseen } from '@/hooks/use-unseen'
import { countsLabel } from '@/lib/chart-query-label'
import { reasonMessage } from '@/lib/error-reasons'
import { getSeriesColor } from '@/lib/event-colors'
import { toastRPCError } from '@/lib/rpc-error'
import { liveOnes, savedKind, usedIn } from '@/lib/saved-events'
import { cn } from '@/lib/utils'
import { ensureFilterSchemaAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { RemoveControl } from '../organization/domain-row'

const SKELETON_BLOCKS = ['h-3 w-full max-w-28', 'h-3 w-full max-w-72', 'h-3 w-14', []]

// A body of its own for each, since what a deletion does takes a line below.
const SavedEventRow = ({ saved, isUnseen }: { saved: SavedEvent; isUnseen: boolean }) => {
  const removeSaved = useSetAtom(deleteSavedEventAtom)
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const edit = useRef<HTMLButtonElement>(null)
  const { displayName } = saved
  const where = usedIn(saved)

  const closeForm = () => {
    flushSync(() => setEditing(false))
    edit.current?.focus()
  }

  const remove = async () => {
    setRemoving(true)
    try {
      await removeSaved(saved)
    } catch (err) {
      toastRPCError(err, t`Couldn't remove the saved event`)
    } finally {
      setConfirming(false)
      setRemoving(false)
    }
  }

  if (editing) {
    return (
      <tbody className="border-b border-border/50">
        <tr>
          <td colSpan={4} className="py-2">
            <SavedEventForm saved={saved} onClose={closeForm} />
          </td>
        </tr>
      </tbody>
    )
  }

  return (
    <tbody
      className="group border-b border-border/50 transition-colors hover:bg-muted/40"
      onMouseLeave={() => setConfirming(false)}
      // The keyboard's way out. On keydown, since Shift and Tab lead to the pencil, which has to be back by then.
      onKeyDown={({ key }) => {
        if (key === 'Escape' || key === 'Tab') setConfirming(false)
      }}
    >
      <tr>
        <td className="py-2.5 pr-4 text-sm max-sm:pr-2">
          <span className="flex items-baseline gap-1.5">
            <SavedMark color={getSeriesColor(savedKind(saved)).dot} />
            <span translate="no" className="min-w-0 wrap-anywhere">
              {displayName}
            </span>
          </span>
        </td>
        <td className="py-2.5 pr-4 text-xs text-muted-foreground max-sm:pr-2">
          <div className="flex flex-wrap gap-x-2">
            <span translate="no" className="wrap-anywhere">
              {countsLabel(saved)}
            </span>
            {isUnseen && (
              <span className="whitespace-nowrap text-faint">
                <Trans>none yet</Trans>
              </span>
            )}
          </div>
        </td>
        <td className="py-2.5 pr-4 text-xs text-muted-foreground tabular-nums max-sm:pr-2">{where || '–'}</td>
        <td className="py-2.5">
          <div className="flex min-h-5.5 items-center justify-end gap-1 max-sm:gap-0">
            <Can action="update" resource="saved_event">
              <button
                ref={edit}
                type="button"
                onClick={() => setEditing(true)}
                disabled={removing}
                aria-label={t`Edit ${displayName}`}
                className={cn(
                  'shrink-0 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 any-pointer-coarse:opacity-100 print:hidden',
                  // A narrow window has room for one of the two.
                  confirming && 'max-lg:hidden',
                )}
              >
                <Pencil className="size-3.5" />
              </button>
            </Can>
            <Can action="delete" resource="saved_event">
              <RemoveControl
                name={displayName}
                confirming={confirming}
                removing={removing}
                onConfirm={() => setConfirming(true)}
                onRemove={remove}
                onCancel={() => setConfirming(false)}
              />
            </Can>
          </div>
        </td>
      </tr>
      {(confirming || removing) && where && (
        <tr>
          {/* Keyed by what it says, since a page translator keeps the words of the one before. */}
          <td key={where} colSpan={4} className="pb-2.5 text-xs text-muted-foreground">
            <Trans>Used in {where}. A chart with it will say that it was deleted, and draw nothing.</Trans>
          </td>
        </tr>
      )}
    </tbody>
  )
}

const SavedEventsTable = ({ events }: { events: SavedEvent[] | null }) => {
  const unseen = useUnseen(events?.map(savedKind) ?? [])
  return (
    <table className="w-full">
      {/* Set, so the columns stay put when the rows land. On a phone, a name needs more, or it breaks inside a word. */}
      <colgroup>
        <col className="w-[24%] max-sm:w-[30%]" />
        <col className="w-[44%] max-sm:w-[38%]" />
        <col className="w-[22%]" />
        <col className="w-[10%]" />
      </colgroup>
      <thead>
        <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
          <th className="py-2 pr-4 text-left font-medium max-sm:pr-2">
            <Trans>Name</Trans>
          </th>
          <th className="py-2 pr-4 text-left font-medium max-sm:pr-2">
            <Trans context="what a saved event counts">Counts</Trans>
          </th>
          <th className="py-2 pr-4 text-left font-medium max-sm:pr-2">
            <Trans context="the tiles and links with a saved event">Used in</Trans>
          </th>
          <th />
        </tr>
      </thead>
      {events ? (
        events.map(saved => <SavedEventRow key={saved.id} saved={saved} isUnseen={unseen.includes(savedKind(saved))} />)
      ) : (
        <SkeletonRows className="h-10.75" blocks={SKELETON_BLOCKS} rows={2} />
      )}
    </table>
  )
}

export const SavedEvents = () => {
  const found = useAtomValue(savedEventsAtom)
  const load = useSetAtom(loadSavedEventsAtom)
  const readEvents = useSetAtom(ensureFilterSchemaAtom)
  const canAdd = useCan()('create', 'saved_event')
  const [adding, setAdding] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const newOne = useRef<HTMLButtonElement>(null)
  const events = found?.events ? liveOnes(found.events) : null
  const count = events?.length

  // Read again even where a page has just done it: a chart that was saved since is counted then.
  useEffect(() => {
    void load()
  }, [load])
  // By them it says which haven't come in.
  useEffect(() => {
    if (count) void readEvents()
  }, [count, readEvents])

  const retry = async () => {
    setRetrying(true)
    await load()
    setRetrying(false)
  }

  const closeForm = () => {
    flushSync(() => setAdding(false))
    newOne.current?.focus()
  }

  // A server from before them.
  if (found && !found.available) return null

  const isLost = !events && !!found?.failed

  return (
    <section>
      <SectionHeader
        title={t`Saved events`}
        count={count}
        description={t`One name for something that comes in as different events, or only under some conditions. Pick it in a chart like any event.`}
      />
      {found?.failed && (
        <LoadError message={t`Couldn't load the saved events`} retry={retry} disabled={retrying} className="mb-3" />
      )}
      {count === 0 && (
        <p className="text-sm text-muted-foreground">
          <Trans>This project has no saved events.</Trans>
        </p>
      )}
      {count !== 0 && !isLost && <SavedEventsTable events={events} />}

      {canAdd && adding && (
        <div className="mt-3">
          <SavedEventForm onClose={closeForm} />
        </div>
      )}
      {canAdd && !adding && !isLost && (count ?? 0) < MAX_SAVED_EVENTS && (
        <Button
          ref={newOne}
          variant="outline"
          size="sm"
          onClick={() => setAdding(true)}
          disabled={!events}
          className="mt-3 print:hidden"
        >
          <Plus />
          <Trans>New saved event</Trans>
        </Button>
      )}
      {canAdd && !adding && (count ?? 0) >= MAX_SAVED_EVENTS && (
        <p className="mt-3 text-xs text-muted-foreground">{reasonMessage('SAVED_EVENT_LIMIT_REACHED')}</p>
      )}
    </section>
  )
}
