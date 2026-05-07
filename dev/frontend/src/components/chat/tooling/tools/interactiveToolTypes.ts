export type InteractiveToolIconKey = 'terminal' | 'upload' | 'wrench'
export type InteractiveToolChannel = 'terminal' | 'upload' | null

export interface InteractiveToolCapability {
  channel: Exclude<InteractiveToolChannel, null>
  supportsTerminalInput?: boolean
  iconKey: InteractiveToolIconKey
}
