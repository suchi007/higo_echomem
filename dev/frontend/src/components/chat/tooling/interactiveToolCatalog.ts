import { sshExecuteInteractiveCapability } from './tools/sshExecuteInteractive'
import { sshUploadRequestInteractiveCapability } from './tools/sshUploadRequestInteractive'
import type {
  InteractiveToolCapability,
  InteractiveToolChannel,
  InteractiveToolIconKey,
} from './tools/interactiveToolTypes'

export type { InteractiveToolChannel, InteractiveToolIconKey }

const INTERACTIVE_TOOL_CAPABILITIES: Record<string, InteractiveToolCapability> = {
  ssh_execute: sshExecuteInteractiveCapability,
  ssh_upload_request: sshUploadRequestInteractiveCapability,
}

function getToolCapability(toolName?: string): InteractiveToolCapability | undefined {
  if (!toolName) {
    return undefined
  }
  return INTERACTIVE_TOOL_CAPABILITIES[toolName]
}

export function getInteractiveToolChannel(toolName?: string): InteractiveToolChannel {
  return getToolCapability(toolName)?.channel || null
}

export function isTerminalInteractiveTool(toolName?: string): boolean {
  return getInteractiveToolChannel(toolName) === 'terminal'
}

export function isUploadInteractiveTool(toolName?: string): boolean {
  return getInteractiveToolChannel(toolName) === 'upload'
}

export function supportsTerminalInput(toolName?: string): boolean {
  return getToolCapability(toolName)?.supportsTerminalInput === true
}

export function getInteractiveToolIconKey(
  toolName?: string,
  panelType?: 'terminal' | 'upload' | 'custom',
): InteractiveToolIconKey {
  const fromCapability = getToolCapability(toolName)?.iconKey
  if (fromCapability) {
    return fromCapability
  }

  if (panelType === 'terminal') {
    return 'terminal'
  }
  if (panelType === 'upload') {
    return 'upload'
  }
  return 'wrench'
}
