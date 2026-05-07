import { UploadToolInteractionPanel } from '../../UploadToolInteractionPanel'
import type { SshUploadInteractionPanelEntry } from './useSshUploadRequestInteraction'

interface SshUploadRequestPanelsProps {
  entries: SshUploadInteractionPanelEntry[]
  isPanelMinimized: (panelId: string | null) => boolean
  setPanelMinimized: (panelId: string, minimized: boolean) => void
  sshEnvNames: Record<string, string>
  getSelectedUploadFiles: (key: string) => File[]
  handleUploadFileSelection: (key: string, files: File[]) => void
  handleConfirmUploadInteraction: (key: string) => Promise<void>
  handleCancelUploadInteraction: (key: string) => Promise<void>
}

export function SshUploadRequestPanels({
  entries,
  isPanelMinimized,
  setPanelMinimized,
  sshEnvNames,
  getSelectedUploadFiles,
  handleUploadFileSelection,
  handleConfirmUploadInteraction,
  handleCancelUploadInteraction,
}: SshUploadRequestPanelsProps) {
  return (
    <>
      {entries.map((entry) => {
        return (
          <UploadToolInteractionPanel
            key={entry.key}
            visible={!isPanelMinimized(entry.key)}
            args={entry.interaction.args}
            sshEnvName={sshEnvNames[entry.interaction.args.envId]}
            selectedFiles={getSelectedUploadFiles(entry.interaction.key)}
            uploadSubmitting={entry.submitting}
            uploadProgress={entry.progress}
            onSelectFiles={(files) => {
              handleUploadFileSelection(entry.interaction.key, files)
            }}
            onConfirm={() => {
              void handleConfirmUploadInteraction(entry.interaction.key)
            }}
            onCancel={() => {
              void handleCancelUploadInteraction(entry.interaction.key)
            }}
            onMinimize={() => {
              setPanelMinimized(entry.key, true)
            }}
          />
        )
      })}
    </>
  )
}
