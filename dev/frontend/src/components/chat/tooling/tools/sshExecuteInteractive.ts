import type { InteractiveToolCapability } from './interactiveToolTypes'

export const sshExecuteInteractiveCapability: InteractiveToolCapability = {
  channel: 'terminal',
  supportsTerminalInput: true,
  iconKey: 'terminal',
}
