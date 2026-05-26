/**
 * SSH 环境管理服务
 * 对应后端 /ssh-environments API
 */

import { ApiError, get, post, postForm, put, del } from '../client'
import { API_URL, getCsrfToken } from '../config'
import type {
  SSHEnvironment,
  SSHUploadResponse,
  AccessMapping,
  CreateAccessMappingRequest,
  CreateSSHEnvironmentRequest,
  UpdateSSHEnvironmentRequest,
  HealthCheckResponse,
  ConnectResponse,
  RestartResponse,
} from '../types'

/**
 * 获取 SSH 环境列表
 */
export async function getSSHEnvironments(): Promise<SSHEnvironment[]> {
  return get<SSHEnvironment[]>('/ssh-environments')
}

/**
 * 获取默认 SSH 环境
 */
export async function getDefaultSSHEnvironment(): Promise<SSHEnvironment | null> {
  return get<SSHEnvironment | null>('/ssh-environments/default')
}

/**
 * 获取 SSH 环境详情
 */
export async function getSSHEnvironment(id: string): Promise<SSHEnvironment> {
  return get<SSHEnvironment>(`/ssh-environments/${id}`)
}

/**
 * 创建 SSH 环境
 */
export async function createSSHEnvironment(
  data: CreateSSHEnvironmentRequest
): Promise<SSHEnvironment> {
  return post<SSHEnvironment>('/ssh-environments', data)
}

/**
 * 更新 SSH 环境
 */
export async function updateSSHEnvironment(
  id: string,
  data: UpdateSSHEnvironmentRequest
): Promise<void> {
  return put<void>(`/ssh-environments/${id}`, data)
}

/**
 * 删除 SSH 环境
 */
export async function deleteSSHEnvironment(id: string): Promise<void> {
  return del(`/ssh-environments/${id}`)
}

/**
 * 检查 SSH 环境健康状态
 */
export async function healthCheckSSHEnvironment(id: string): Promise<HealthCheckResponse> {
  return get<HealthCheckResponse>(`/ssh-environments/${id}/health`)
}

/**
 * 手动连接 SSH 环境
 */
export async function connectSSHEnvironment(id: string): Promise<ConnectResponse> {
  return post<ConnectResponse>(`/ssh-environments/${id}/connect`, {})
}

/**
 * 重启 SSH 环境
 */
export async function restartSSHEnvironment(id: string): Promise<RestartResponse> {
  return post<RestartResponse>(`/ssh-environments/${id}/restart`, {})
}

/**
 * 设置默认 SSH 环境
 */
export async function setDefaultSSHEnvironment(id: string): Promise<SSHEnvironment> {
  return post<SSHEnvironment>(`/ssh-environments/${id}/default`, {})
}

function isSSHUploadResponse(value: unknown): value is SSHUploadResponse {
  if (!value || typeof value !== 'object') {
    return false
  }

  const payload = value as Record<string, unknown>
  return (
    typeof payload.envId === 'string' &&
    typeof payload.path === 'string' &&
    !!payload.summary &&
    Array.isArray(payload.files)
  )
}


/**
 * 获取 SSH 环境访问映射列表
 */
export async function getSSHEnvironmentAccessMappings(id: string): Promise<AccessMapping[]> {
  return get<AccessMapping[]>(`/ssh-environments/${id}/access-mappings`)
}

/**
 * 刷新 SSH 环境访问映射健康状态（批量）
 */
export async function healthCheckSSHEnvironmentAccessMappings(id: string): Promise<AccessMapping[]> {
  return post<AccessMapping[]>(`/ssh-environments/${id}/access-mappings/health-check`, {})
}

/**
 * 创建 SSH 环境访问映射
 */
export async function createSSHEnvironmentAccessMapping(
  id: string,
  data: CreateAccessMappingRequest,
): Promise<AccessMapping> {
  return post<AccessMapping>(`/ssh-environments/${id}/access-mappings`, data)
}

/**
 * 删除 SSH 环境访问映射
 */
export async function deleteSSHEnvironmentAccessMapping(id: string, mappingId: string): Promise<void> {
  return del(`/ssh-environments/${id}/access-mappings/${mappingId}`)
}

/**
 * 刷新单个 SSH 环境访问映射健康状态
 */
export async function healthCheckSSHEnvironmentAccessMapping(
  id: string,
  mappingId: string,
): Promise<AccessMapping> {
  return post<AccessMapping>(`/ssh-environments/${id}/access-mappings/${mappingId}/health-check`, {})
}

/**
 * 上传文件到 SSH 环境
 */
export async function uploadSSHEnvironmentFiles(
  id: string,
  payload: {
    path: string
    overwrite?: boolean
    files: File[]
  },
  options?: {
    onProgress?: (progress: { loaded: number; total?: number; percent?: number }) => void
    signal?: AbortSignal
    onXhrCreated?: (xhr: XMLHttpRequest) => void
  }
): Promise<SSHUploadResponse> {
  const formData = new FormData()
  formData.append('path', payload.path)
  if (payload.overwrite !== undefined) {
    formData.append('overwrite', payload.overwrite ? 'true' : 'false')
  }
  payload.files.forEach((file) => {
    formData.append('files', file)
  })

  if (!options?.onProgress && !options?.signal) {
    return postForm<SSHUploadResponse>(`/ssh-environments/${id}/upload`, formData)
  }

  return new Promise<SSHUploadResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    options?.onXhrCreated?.(xhr)
    let settled = false
    let removeAbortListener: (() => void) | null = null

    const cleanup = () => {
      if (removeAbortListener) {
        removeAbortListener()
        removeAbortListener = null
      }
    }

    const rejectOnce = (error: unknown) => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      reject(error)
    }

    const resolveOnce = (data: SSHUploadResponse) => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      resolve(data)
    }

    xhr.open('POST', `${API_URL}/ssh-environments/${encodeURIComponent(id)}/upload`, true)
    xhr.withCredentials = true

    const csrfToken = getCsrfToken()
    if (csrfToken) {
      xhr.setRequestHeader('X-CSRF-Token', csrfToken)
    }

    xhr.upload.onprogress = (event: ProgressEvent<EventTarget>) => {
      if (event.lengthComputable && event.total > 0) {
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100))
        options.onProgress?.({ loaded: event.loaded, total: event.total, percent })
        return
      }

      options.onProgress?.({ loaded: event.loaded })
    }

    xhr.onerror = () => {
      rejectOnce(new ApiError('网络错误', 50000))
    }

    xhr.onabort = () => {
      rejectOnce(new DOMException('Upload aborted', 'AbortError'))
    }

    xhr.onload = () => {
      let parsed: unknown = null
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null
      } catch {
        parsed = null
      }

      if (xhr.status < 200 || xhr.status >= 300) {
        const message =
          parsed && typeof parsed === 'object' && 'message' in parsed
            ? String((parsed as { message?: unknown }).message || '请求失败')
            : '请求失败'
        rejectOnce(new ApiError(message, xhr.status || 50000))
        return
      }

      if (!parsed || typeof parsed !== 'object' || !('code' in parsed)) {
        if (isSSHUploadResponse(parsed)) {
          resolveOnce(parsed)
          return
        }

        rejectOnce(new ApiError('上传响应格式错误', 50000))
        return
      }

      const response = parsed as { code: number; message?: string; data?: SSHUploadResponse }
      if (response.code !== 0 || !response.data) {
        rejectOnce(new ApiError(response.message || '上传失败', response.code || 50000))
        return
      }

      resolveOnce(response.data)
    }

    if (options.signal) {
      const abortHandler = () => {
        xhr.abort()
      }

      if (options.signal.aborted) {
        abortHandler()
      } else {
        options.signal.addEventListener('abort', abortHandler, { once: true })
        removeAbortListener = () => {
          options.signal?.removeEventListener('abort', abortHandler)
        }
      }
    }

    xhr.send(formData)
  })
}
