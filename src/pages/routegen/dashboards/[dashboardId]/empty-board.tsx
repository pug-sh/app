import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Download } from 'lucide-react'
import { type Ref, useRef } from 'react'
import BusyLabel from '@/components/busy-label'
import { Button } from '@/components/ui/button'
import { sentenceGap } from '@/lib/intl'
import { dashboardTemplatesFor } from '../dashboard-templates'
import { McpGuideLink } from '../mcp-guide-link'
import { DashboardTemplatePicker, InlineTemplatePicker } from '../template-picker'
import type { useDashboardEditor } from './use-dashboard-editor'

const BuildWithAgentHint = () => (
  <>
    <Trans>
      Or connect Claude or another AI assistant to Pug's MCP server and ask it to build this dashboard for you.
    </Trans>
    {sentenceGap()}
    <McpGuideLink>
      <Trans>Setup guide</Trans>
    </McpGuideLink>
  </>
)

// What an empty dashboard can start from: a template, a file exported from another project, or a first tile.
export const EmptyBoard = ({
  editor,
  pickerRef,
  reading,
  onFile,
}: {
  editor: ReturnType<typeof useDashboardEditor>
  pickerRef: Ref<HTMLDivElement>
  reading: boolean
  onFile: (file: File) => void
}) => {
  const { templateContext, handleSelectDashboardTemplate, handleSelectTemplate } = editor
  const templates = dashboardTemplatesFor(templateContext)
  const inputRef = useRef<HTMLInputElement>(null)
  const importFile = (
    <Button
      variant="link"
      size="xs"
      className="-my-0.5 -mr-2"
      disabled={reading}
      onClick={() => inputRef.current?.click()}
    >
      <Download />
      <BusyLabel busy={reading}>{t`Import a file`}</BusyLabel>
    </Button>
  )
  return (
    <>
      {/* Not beside its link, which moves when the templates arrive: a file being picked meanwhile would be lost. */}
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        aria-label={t`Dashboard file`}
        className="hidden"
        onChange={event => {
          const [file] = event.target.files ?? []
          // Cleared so picking the same file again still fires a change.
          event.target.value = ''
          if (file) onFile(file)
        }}
      />
      {templates.length > 0 ? (
        <DashboardTemplatePicker templates={templates} onSelect={handleSelectDashboardTemplate} action={importFile} />
      ) : null}
      <InlineTemplatePicker
        ref={pickerRef}
        onSelect={handleSelectTemplate}
        context={templateContext}
        hint={<BuildWithAgentHint />}
        action={templates.length > 0 ? undefined : importFile}
      />
    </>
  )
}
