import type { InteractiveToolCapability } from './interactiveToolTypes'

export interface SshUploadRequestArgs {
  envId: string
  path: string
  overwrite: boolean
  accept: string
  maxFiles: number
}

export function parseSshUploadRequestArgs(parameters: object | undefined): SshUploadRequestArgs | null {
  if (!parameters || typeof parameters !== 'object') {
    return null
  }

  const payload = parameters as Record<string, unknown>
  if (typeof payload.envId !== 'string' || !payload.envId.trim()) {
    return null
  }
  if (typeof payload.path !== 'string' || !payload.path.trim()) {
    return null
  }

  return {
    envId: payload.envId.trim(),
    path: payload.path.trim(),
    overwrite: payload.overwrite === true,
    accept: typeof payload.accept === 'string' && payload.accept.trim() ? payload.accept : '*/*',
    maxFiles:
      typeof payload.maxFiles === 'number' && Number.isFinite(payload.maxFiles) && payload.maxFiles > 0
        ? Math.floor(payload.maxFiles)
        : 20,
  }
}

export const sshUploadRequestInteractiveCapability: InteractiveToolCapability = {
  channel: 'upload',
  iconKey: 'upload',
}
