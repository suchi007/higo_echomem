import { API_URL, ensureAuthCookieFromStorage } from '../config'
import { ApiError, getRaw } from '../client'

export interface SSHFileProbeResult {
  response: Response
  blob: Blob
}

export interface SSHFileMeta {
  contentType: string
  contentLength?: number
  contentDisposition?: string
  fileName?: string
}

function encodePathPreservingSlashes(path: string): string {
  const normalizedPath = path.replace(/\\/g, '/')
  const hasLeadingSlash = normalizedPath.startsWith('/')
  const trimmedPath = hasLeadingSlash ? normalizedPath.slice(1) : normalizedPath
  const encodedPath = trimmedPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')

  if (!hasLeadingSlash) {
    return encodedPath
  }

  return encodedPath ? `%2F${encodedPath}` : '%2F'
}

function normalizeSSHFilePath(path: string): string {
  const normalized = path.replace(/\\/g, '/').trim()
  if (!normalized) {
    return normalized
  }

  return normalized.startsWith('/') ? normalized : `/${normalized}`
}

function buildSSHFileEndpoint(envId: string, path: string): string {
  const encodedEnvId = encodeURIComponent(envId)
  const encodedPath = encodePathPreservingSlashes(normalizeSSHFilePath(path))
  return `/ssh-environments/${encodedEnvId}/files/${encodedPath}`
}

function buildSSHFileDownloadEndpoint(envId: string, path: string): string {
  const encodedEnvId = encodeURIComponent(envId)
  const encodedPath = encodePathPreservingSlashes(normalizeSSHFilePath(path))
  return `/ssh-environments/${encodedEnvId}/download/${encodedPath}`
}

function extractFileNameFromContentDisposition(contentDisposition?: string): string | undefined {
  if (!contentDisposition) {
    return undefined
  }

  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8Match?.[1]) {
    return decodeURIComponent(utf8Match[1])
  }

  const basicMatch = contentDisposition.match(/filename="?([^";]+)"?/i)
  if (basicMatch?.[1]) {
    return basicMatch[1]
  }

  return undefined
}

export function extractSSHFileMeta(response: Response): SSHFileMeta {
  const contentType = response.headers.get('content-type') || 'application/octet-stream'
  const contentLengthValue = response.headers.get('content-length')
  const contentDisposition = response.headers.get('content-disposition') || undefined

  return {
    contentType,
    contentDisposition,
    contentLength: contentLengthValue ? Number(contentLengthValue) : undefined,
    fileName: extractFileNameFromContentDisposition(contentDisposition),
  }
}

export async function fetchSSHFilePreviewProbe(envId: string, path: string): Promise<SSHFileProbeResult> {
  const request = async (resolvedPath: string): Promise<SSHFileProbeResult> => {
    const response = await getRaw(buildSSHFileEndpoint(envId, resolvedPath), {
      headers: {
        Range: 'bytes=0-65535',
      },
    })
    const blob = await response.blob()
    return { response, blob }
  }

  try {
    return await request(path)
  } catch (error) {
    if (error instanceof ApiError && error.code === 404 && !path.startsWith('/')) {
      return request(`/${path}`)
    }
    throw error
  }
}

export async function downloadSSHFileBlob(envId: string, path: string): Promise<{ response: Response; blob: Blob }> {
  const request = async (resolvedPath: string): Promise<{ response: Response; blob: Blob }> => {
    const response = await getRaw(buildSSHFileEndpoint(envId, resolvedPath))
    const blob = await response.blob()
    return { response, blob }
  }

  try {
    return await request(path)
  } catch (error) {
    if (error instanceof ApiError && error.code === 404 && !path.startsWith('/')) {
      return request(`/${path}`)
    }
    throw error
  }
}

export function buildSSHFileDownloadUrl(envId: string, path: string): string {
  // Native download requests cannot attach Authorization headers,
  // so ensure cookie auth is available under the current site first.
  ensureAuthCookieFromStorage()
  return `${API_URL}${buildSSHFileDownloadEndpoint(envId, path)}`
}

export function buildSSHFilePreviewUrl(envId: string, path: string): string {
  // iframe requests cannot attach Authorization headers,
  // so ensure cookie auth is available under the current site first.
  ensureAuthCookieFromStorage()
  return `${API_URL}${buildSSHFileEndpoint(envId, path)}`
}
