import type { SSHFileTarget } from './types'

const SSH_FILE_PATH_PATTERN = /\/ssh-environments\/([^/]+)\/files\/(.+)$/

export function parseSSHFileTarget(href: string, baseUrl: string = window.location.origin): SSHFileTarget | null {
  let parsed: URL
  try {
    parsed = new URL(href, baseUrl)
  } catch {
    return null
  }

  const match = parsed.pathname.match(SSH_FILE_PATH_PATTERN)
  if (!match) {
    return null
  }

  const [, rawEnvId, rawPath] = match
  const envId = decodeURIComponent(rawEnvId)
  const path = decodeURIComponent(rawPath)

  if (!envId || !path) {
    return null
  }

  return {
    envId,
    path,
    originalHref: href,
  }
}
