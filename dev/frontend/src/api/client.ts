/**
 * API 客户端
 * 封装 fetch，提供统一请求处理和错误处理
 * 支持自动刷新 Token 机制
 */

import {
  API_URL,
  clearAuthStorage,
  getCsrfToken,
  setAuthUserRaw,
} from './config'
import type { ApiResponse, ErrorResponse } from './types'

const VERSION_RESPONSE_HEADER = 'x-fe-version'
const CURRENT_BUILD_VERSION = import.meta.env.VITE_APP_VERSION || 'dev'
const VERSION_RELOAD_GUARD_KEY = 'fe:version:reload-guard'
const VERSION_RELOAD_LOCK_KEY = 'fe:version:reload-lock'
const VERSION_RELOAD_LOCK_TTL_MS = 10_000
let versionRefreshTriggered = false

function tryAcquireVersionReloadLock(guardValue: string): boolean {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return true
  }

  const now = Date.now()
  const current = safeParseJson<{ owner?: string; guard?: string; expiresAt?: number }>(
    window.localStorage.getItem(VERSION_RELOAD_LOCK_KEY),
  )

  if (
    current
    && typeof current.expiresAt === 'number'
    && current.expiresAt > now
    && current.guard === guardValue
    && current.owner
    && current.owner !== TAB_ID
  ) {
    return false
  }

  const nextLock = JSON.stringify({
    owner: TAB_ID,
    guard: guardValue,
    expiresAt: now + VERSION_RELOAD_LOCK_TTL_MS,
  })
  window.localStorage.setItem(VERSION_RELOAD_LOCK_KEY, nextLock)

  const confirmed = safeParseJson<{ owner?: string; guard?: string }>(
    window.localStorage.getItem(VERSION_RELOAD_LOCK_KEY),
  )
  return confirmed?.owner === TAB_ID && confirmed?.guard === guardValue
}

function checkVersionAndReload(headers: Headers): void {
  const serverVersion = headers.get(VERSION_RESPONSE_HEADER)?.trim()
  if (!serverVersion || versionRefreshTriggered) {
    return
  }

  if (serverVersion === CURRENT_BUILD_VERSION) {
    if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
      window.sessionStorage.removeItem(VERSION_RELOAD_GUARD_KEY)
    }
    return
  }

  const guardValue = `${CURRENT_BUILD_VERSION}=>${serverVersion}`
  if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
    const reloadedFor = window.sessionStorage.getItem(VERSION_RELOAD_GUARD_KEY)
    if (reloadedFor === guardValue) {
      return
    }
  }

  if (!tryAcquireVersionReloadLock(guardValue)) {
    return
  }

  if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
    window.sessionStorage.setItem(VERSION_RELOAD_GUARD_KEY, guardValue)
  }

  versionRefreshTriggered = true
  window.location.reload()
}

export class ApiError extends Error {
  code: number
  data?: ErrorResponse['data']

  constructor(message: string, code: number, data?: ErrorResponse['data']) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.data = data
  }
}

interface RequestOptions extends RequestInit {
  params?: Record<string, string | number | boolean | undefined>
}

interface RawRequestOptions extends RequestInit {
  params?: Record<string, string | number | boolean | undefined>
}

// Token 刷新状态管理
let isRefreshing = false
let refreshSubscribers: Array<(ok: boolean) => void> = []
let refreshPromise: Promise<boolean> | null = null

// 跨标签页 refresh 单飞：防止多个 tab 同时刷新导致旧 refresh token 失效
const REFRESH_LOCK_KEY = 'auth:refresh:lock'
const REFRESH_SIGNAL_KEY = 'auth:refresh:signal'
const REFRESH_LOCK_TTL_MS = 10_000
const REFRESH_WAIT_TIMEOUT_MS = 12_000
const TAB_ID = `${Date.now()}-${Math.random().toString(36).slice(2)}`

type RefreshSignal = {
  ok: boolean
  owner: string
  ts: number
}

function canUseWebLocks(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.locks !== 'undefined'
}

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function safeParseJson<T>(raw: string | null): T | null {
  if (!raw) {
    return null
  }

  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function tryAcquireRefreshLock(): boolean {
  if (!canUseStorage()) {
    return true
  }

  const now = Date.now()
  const current = safeParseJson<{ owner?: string; expiresAt?: number }>(
    window.localStorage.getItem(REFRESH_LOCK_KEY),
  )

  if (
    current &&
    typeof current.expiresAt === 'number' &&
    current.expiresAt > now &&
    current.owner &&
    current.owner !== TAB_ID
  ) {
    return false
  }

  const nextLock = JSON.stringify({ owner: TAB_ID, expiresAt: now + REFRESH_LOCK_TTL_MS })
  window.localStorage.setItem(REFRESH_LOCK_KEY, nextLock)

  const confirmed = safeParseJson<{ owner?: string }>(window.localStorage.getItem(REFRESH_LOCK_KEY))
  return confirmed?.owner === TAB_ID
}

function releaseRefreshLock(): void {
  if (!canUseStorage()) {
    return
  }

  const current = safeParseJson<{ owner?: string }>(window.localStorage.getItem(REFRESH_LOCK_KEY))
  if (current?.owner === TAB_ID) {
    window.localStorage.removeItem(REFRESH_LOCK_KEY)
  }
}

function publishRefreshSignal(ok: boolean): void {
  if (!canUseStorage()) {
    return
  }

  const signal: RefreshSignal = { ok, owner: TAB_ID, ts: Date.now() }
  window.localStorage.setItem(REFRESH_SIGNAL_KEY, JSON.stringify(signal))
}

function waitRefreshSignalFromOtherTab(): Promise<'ok' | 'failed' | 'timeout'> {
  if (typeof window === 'undefined') {
    return Promise.resolve('timeout')
  }

  return new Promise((resolve) => {
    let settled = false
    let timeoutId: ReturnType<typeof setTimeout> | null = null

    const done = (result: 'ok' | 'failed' | 'timeout') => {
      if (settled) {
        return
      }
      settled = true
      window.removeEventListener('storage', onStorage)
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
      resolve(result)
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key !== REFRESH_SIGNAL_KEY || !event.newValue) {
        return
      }

      const signal = safeParseJson<RefreshSignal>(event.newValue)
      if (!signal) {
        return
      }

      if (signal.owner === TAB_ID) {
        return
      }

      done(signal.ok ? 'ok' : 'failed')
    }

    window.addEventListener('storage', onStorage)
    timeoutId = setTimeout(() => done('timeout'), REFRESH_WAIT_TIMEOUT_MS)
  })
}

function getRecentRefreshSignal(maxAgeMs = 2500): RefreshSignal | null {
  if (!canUseStorage()) {
    return null
  }

  const signal = safeParseJson<RefreshSignal>(window.localStorage.getItem(REFRESH_SIGNAL_KEY))
  if (!signal || typeof signal.ts !== 'number') {
    return null
  }

  if (Date.now() - signal.ts > maxAgeMs) {
    return null
  }

  return signal
}

/**
 * 订阅 Token 刷新
 */
function subscribeTokenRefresh(callback: (ok: boolean) => void): void {
  refreshSubscribers.push(callback)
}

/**
 * 通知所有订阅者新的 Token（或 null 表示刷新失败）
 */
function onTokenRefreshed(ok: boolean): void {
  refreshSubscribers.forEach(callback => callback(ok))
  refreshSubscribers = []
}

/**
 * 执行 Token 刷新（带锁防止并发刷新）
 */
async function doRefreshToken(): Promise<boolean> {
  // 如果已经在刷新中，复用现有的 Promise
  if (refreshPromise) {
    return refreshPromise
  }

  const performRefreshRequest = async (): Promise<boolean> => {
    try {
      const csrfToken = getCsrfToken()
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({}),
      })

      checkVersionAndReload(response.headers)

      if (!response.ok) {
        throw new Error('刷新失败')
      }

      const data = await response.json()

      let user: unknown
      if (data && typeof data === 'object' && 'code' in data) {
        const wrapped = data as { code: number; message?: string; data?: { user?: unknown } }
        if (wrapped.code !== 0 || !wrapped.data?.user) {
          throw new Error(wrapped.message || '刷新失败')
        }
        user = wrapped.data.user
      } else {
        user = (data as { user?: unknown })?.user
      }

      if (!user || typeof user !== 'object') {
        throw new Error('刷新失败')
      }

      setAuthUserRaw(JSON.stringify(user))

      // 触发 token 刷新成功事件，通知 AuthContext 更新状态
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('auth:tokenRefreshed'))
      }, 0)

      publishRefreshSignal(true)
      return true
    } catch (error) {
      // 刷新失败，清除登录状态
      clearAuthStorage()

      // 触发登出事件，让 AuthContext 处理状态更新
      window.dispatchEvent(new CustomEvent('auth:logout'))

      publishRefreshSignal(false)
      return false
    }
  }

  // 创建新的刷新 Promise
  refreshPromise = (async () => {
    try {
      if (canUseWebLocks()) {
        // 严格串行：同一浏览器上下文内 refresh 必须排队执行。
        return navigator.locks.request('auth:refresh', { mode: 'exclusive' }, async () => {
          const recentSignal = getRecentRefreshSignal()
          if (recentSignal && recentSignal.owner !== TAB_ID) {
            if (recentSignal.ok) {
              setTimeout(() => {
                window.dispatchEvent(new CustomEvent('auth:tokenRefreshed'))
              }, 0)
              return true
            }

            clearAuthStorage()
            window.dispatchEvent(new CustomEvent('auth:logout'))
            return false
          }

          return performRefreshRequest()
        })
      }

      const lockAcquired = tryAcquireRefreshLock()

      if (!lockAcquired) {
        // 其他 tab 正在刷新，等待其结果；超时后才允许继续。
        const signal = await waitRefreshSignalFromOtherTab()

        if (signal === 'ok') {
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent('auth:tokenRefreshed'))
          }, 0)
          return true
        }

        if (signal === 'failed') {
          clearAuthStorage()
          window.dispatchEvent(new CustomEvent('auth:logout'))
          return false
        }

        // 等待超时后重试获取锁，防止持锁页异常退出导致永久卡住
        if (!tryAcquireRefreshLock()) {
          clearAuthStorage()
          window.dispatchEvent(new CustomEvent('auth:logout'))
          return false
        }
      }

      return await performRefreshRequest()
    } finally {
      releaseRefreshLock()

      // 清除刷新状态和 Promise
      isRefreshing = false
      refreshPromise = null
    }
  })()
  
  return refreshPromise
}

/**
 * 构建请求 URL
 */
function buildUrl(endpoint: string, params?: RequestOptions['params']): string {
  let url = `${API_URL}${endpoint}`

  if (params) {
    const searchParams = new URLSearchParams()
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        searchParams.append(key, String(value))
      }
    })
    const queryString = searchParams.toString()
    if (queryString) {
      url += `?${queryString}`
    }
  }

  return url
}

/**
 * 发送 HTTP 请求（带自动刷新 Token 机制）
 */
async function requestWithRetry<T>(
  endpoint: string, 
  options: RequestOptions = {},
  retryCount = 0
): Promise<T> {
  const { params, ...fetchOptions } = options

  const url = buildUrl(endpoint, params)
  const method = (fetchOptions.method || 'GET').toUpperCase()
  const csrfToken = getCsrfToken()

  const headers: Record<string, string> = {}
  const isFormDataBody = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData
  if (!isFormDataBody) {
    headers['Content-Type'] = 'application/json'
  }

  if (fetchOptions.headers) {
    Object.assign(headers, fetchOptions.headers)
  }

  if (csrfToken && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    headers['X-CSRF-Token'] = csrfToken
  }

  try {
    const response = await fetch(url, {
      ...fetchOptions,
      headers,
      credentials: 'include',
    })

    checkVersionAndReload(response.headers)

    // 对于 HTTP 401，尝试刷新 token（统一处理）
    if (response.status === 401) {
      // 避免在刷新 Token 的接口上无限循环
      if (endpoint === '/auth/refresh') {
        throw new ApiError('登录已过期，请重新登录', 401)
      }
      
      // 尝试刷新 Token
      if (!isRefreshing) {
        isRefreshing = true
        const refreshed = await doRefreshToken()
        
        if (refreshed) {
          onTokenRefreshed(true)
          // 重试原请求
          return requestWithRetry(endpoint, options, retryCount + 1)
        } else {
          onTokenRefreshed(false)
          throw new ApiError('登录已过期，请重新登录', 401)
        }
      } else {
        // 如果正在刷新，等待刷新完成
        return new Promise<T>((resolve, reject) => {
          subscribeTokenRefresh((ok) => {
            if (ok) {
              // 刷新成功，使用新 Token 重试
              requestWithRetry<T>(endpoint, options, retryCount + 1)
                .then(resolve)
                .catch(reject)
            } else {
              // 刷新失败
              reject(new ApiError('登录已过期，请重新登录', 401))
            }
          })
        })
      }
    }

    // 204 或空响应体（常见于 DELETE/PUT）直接返回，避免 JSON 解析报错
    if (response.status === 204) {
      return undefined as T
    }

    const rawBody = await response.text()
    if (!rawBody.trim()) {
      return undefined as T
    }

    const data: ApiResponse<T> | ErrorResponse | T = JSON.parse(rawBody)

    // 检查是否是标准 API 响应格式 (有 code 字段)
    if (data && typeof data === 'object' && 'code' in data) {
      // Token 过期错误 (401) - 与 HTTP 401 统一处理
      if (data.code === 401 && retryCount === 0) {
        // 避免在刷新 Token 的接口上无限循环
        if (endpoint === '/auth/refresh') {
          throw new ApiError(data.message || '登录已过期', 401)
        }
        
        // 尝试刷新 Token
        if (!isRefreshing) {
          isRefreshing = true
          const refreshed = await doRefreshToken()
          
          if (refreshed) {
            onTokenRefreshed(true)
            // 重试原请求
            return requestWithRetry(endpoint, options, retryCount + 1)
          } else {
            onTokenRefreshed(false)
            throw new ApiError('登录已过期，请重新登录', 401)
          }
        } else {
          // 如果正在刷新，等待刷新完成
          return new Promise<T>((resolve, reject) => {
            subscribeTokenRefresh((ok) => {
              if (ok) {
                // 刷新成功，使用新 Token 重试
                requestWithRetry<T>(endpoint, options, retryCount + 1)
                  .then(resolve)
                  .catch(reject)
              } else {
                // 刷新失败
                reject(new ApiError('登录已过期，请重新登录', 401))
              }
            })
          })
        }
      }
      
      // API 业务错误 (code !== 0)
      if (data.code !== 0) {
        throw new ApiError(
          data.message || '请求失败',
          data.code,
          'data' in data && data.data ? data.data as ErrorResponse['data'] : undefined
        )
      }
      // 成功响应，返回 data 字段
      return (data as ApiResponse<T>).data
    }

    // HTTP 错误（非401）
    if (!response.ok) {
      throw new ApiError(
        '请求失败',
        response.status,
        undefined
      )
    }

    // 直接返回数据（如登录接口）
    return data as T
  } catch (error) {
    if (error instanceof ApiError) {
      throw error
    }

    // 网络错误或其他错误
    throw new ApiError(
      error instanceof Error ? error.message : '网络错误',
      50000
    )
  }
}

/**
 * 发送 HTTP 请求（公开接口）
 */
function request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  return requestWithRetry<T>(endpoint, options)
}

async function requestRawWithRetry(
  endpoint: string,
  options: RawRequestOptions = {},
  retryCount = 0,
): Promise<Response> {
  const { params, ...fetchOptions } = options
  const url = buildUrl(endpoint, params)
  const method = (fetchOptions.method || 'GET').toUpperCase()
  const csrfToken = getCsrfToken()

  const headers: Record<string, string> = {}
  if (fetchOptions.headers) {
    Object.assign(headers, fetchOptions.headers)
  }

  if (csrfToken && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    headers['X-CSRF-Token'] = csrfToken
  }

  try {
    const response = await fetch(url, {
      ...fetchOptions,
      headers,
      credentials: 'include',
    })

    checkVersionAndReload(response.headers)

    if (response.status === 401 && retryCount === 0) {
      if (endpoint === '/auth/refresh') {
        throw new ApiError('登录已过期，请重新登录', 401)
      }

      if (!isRefreshing) {
        isRefreshing = true
        const refreshed = await doRefreshToken()
        if (!refreshed) {
          onTokenRefreshed(false)
          throw new ApiError('登录已过期，请重新登录', 401)
        }
        onTokenRefreshed(true)
        return requestRawWithRetry(endpoint, options, retryCount + 1)
      }

      return new Promise<Response>((resolve, reject) => {
        subscribeTokenRefresh((ok) => {
          if (!ok) {
            reject(new ApiError('登录已过期，请重新登录', 401))
            return
          }

          requestRawWithRetry(endpoint, options, retryCount + 1)
            .then(resolve)
            .catch(reject)
        })
      })
    }

    if (!response.ok) {
      throw new ApiError('请求失败', response.status)
    }

    return response
  } catch (error) {
    if (error instanceof ApiError) {
      throw error
    }

    throw new ApiError(
      error instanceof Error ? error.message : '网络错误',
      50000,
    )
  }
}

/**
 * GET 请求
 */
export function get<T>(endpoint: string, params?: Record<string, string | number | boolean | undefined>): Promise<T> {
  return request<T>(endpoint, { method: 'GET', params })
}

/**
 * GET 原始响应（用于文件下载/预览）
 */
export function getRaw(endpoint: string, options: RawRequestOptions = {}): Promise<Response> {
  return requestRawWithRetry(endpoint, {
    ...options,
    method: 'GET',
  })
}

/**
 * POST 请求
 */
export function post<T>(endpoint: string, body: unknown): Promise<T> {
  return request<T>(endpoint, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/**
 * POST FormData 请求
 */
export function postForm<T>(endpoint: string, body: FormData): Promise<T> {
  return request<T>(endpoint, {
    method: 'POST',
    body,
  })
}

/**
 * PUT 请求
 */
export function put<T>(endpoint: string, body: unknown): Promise<T> {
  return request<T>(endpoint, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

/**
 * DELETE 请求
 */
export function del(endpoint: string): Promise<void> {
  return request<void>(endpoint, { method: 'DELETE' })
}

/**
 * SSE 流式请求
 */
export interface SSEOptions {
  lastEventId?: number
  onMessage: (data: unknown) => void
  onError?: (error: Error) => void
  onDone?: (stopReason?: 'stop' | 'length' | 'error') => void
  shouldContinue?: () => boolean
  maxRetries?: number
  retryBaseDelayMs?: number
  retryMaxDelayMs?: number
  retryJitterRatio?: number
}

export function requestSSE(
  endpoint: string,
  params: Record<string, string | number>,
  options: SSEOptions
): () => void {
  const url = buildUrl(endpoint, params)

  const headers: Record<string, string> = {
    'Accept': 'text/event-stream',
  }

  let activeController: AbortController | null = null
  let closed = false
  let attempt = 0
  let receivedDone = false
  let lastSeenEventId = options.lastEventId ?? -1
  let hasLastEventId = typeof options.lastEventId === 'number'
  const maxRetries = options.maxRetries ?? 6
  const retryBaseDelayMs = options.retryBaseDelayMs ?? 800
  const retryMaxDelayMs = options.retryMaxDelayMs ?? 8000
  const retryJitterRatio = options.retryJitterRatio ?? 0.3

  const canContinue = (): boolean => {
    if (closed || receivedDone) {
      return false
    }
    return options.shouldContinue ? options.shouldContinue() : true
  }

  const shouldRetry = (error: unknown): boolean => {
    if (!canContinue()) {
      return false
    }

    if (error instanceof Error) {
      if (error.name === 'AbortError') {
        return false
      }

      if (error.message.startsWith('HTTP ')) {
        const status = Number(error.message.replace('HTTP ', ''))
        // 4xx（除429）通常是参数/鉴权问题，不做重试
        if (Number.isFinite(status) && status >= 400 && status < 500 && status !== 429) {
          return false
        }
      }
    }

    return true
  }

  const connect = () => {
    if (!canContinue()) {
      closed = true
      activeController?.abort()
      return
    }

    const controller = new AbortController()
    activeController = controller

    const requestHeaders: Record<string, string> = {
      ...headers,
    }
    if (hasLastEventId) {
      requestHeaders['Last-Event-ID'] = String(lastSeenEventId)
    }

    fetch(url, {
      method: 'GET',
      headers: requestHeaders,
      signal: controller.signal,
      credentials: 'include',
    })
      .then(async (response) => {
        if (!response.ok) {
          // HTTP 401 未授权 - 触发登出（SSE 无法自动刷新 token）
          if (response.status === 401) {
            clearAuthStorage()
            // 延迟触发，避免竞态
            setTimeout(() => {
              window.dispatchEvent(new CustomEvent('auth:logout'))
            }, 0)
          }
          throw new Error(`HTTP ${response.status}`)
        }

        attempt = 0
        const reader = response.body?.getReader()
        if (!reader) {
          throw new Error('无法读取响应流')
        }

        const decoder = new TextDecoder()
        let buffer = ''
        let currentEventType = 'message'
        let currentEventId: number | null = null
        let dataLines: string[] = []

        const dispatchEvent = () => {
          if (!dataLines.length) {
            currentEventType = 'message'
            currentEventId = null
            return
          }

          const data = dataLines.join('\n')
          dataLines = []

          if (currentEventId !== null && Number.isFinite(currentEventId) && currentEventId > lastSeenEventId) {
            lastSeenEventId = currentEventId
            hasLastEventId = true
          }

          try {
            const parsed = JSON.parse(data)
            ;(parsed as { eventType?: string }).eventType = currentEventType

            if (currentEventType === 'done') {
              receivedDone = true
              options.onDone?.(parsed.stopReason as 'stop' | 'length' | 'error' | undefined)
              controller.abort()
              return
            }

            if (currentEventType === 'error') {
              const errorMessage =
                (typeof parsed.message === 'string' && parsed.message)
                || (typeof parsed.error === 'string' && parsed.error)

              // error 事件在本协议里是终止性事件；即使服务端遗漏 done，也不应继续重试。
              receivedDone = true

              if (errorMessage) {
                options.onError?.(new Error(errorMessage))
              } else {
                options.onError?.(new Error('流式响应发生错误，但未返回具体错误信息'))
              }
            } else {
              options.onMessage(parsed)
            }
          } catch {
            options.onMessage(data)
          } finally {
            currentEventType = 'message'
            currentEventId = null
          }
        }

        while (true) {
          const { done, value } = await reader.read()
          if (done) {
            if (!receivedDone) {
              throw new Error('SSE_EOF_BEFORE_DONE')
            }
            break
          }

          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() || ''

          for (const rawLine of lines) {
            const line = rawLine.replace(/\r$/, '')

            if (line === '') {
              dispatchEvent()
              continue
            }

            if (line.startsWith(':')) {
              continue
            }

            if (line.startsWith('id:')) {
              const idValue = Number(line.slice(3).trim())
              if (Number.isInteger(idValue)) {
                currentEventId = idValue
              }
              continue
            }

            if (line.startsWith('event:')) {
              currentEventType = line.slice(6).trim() || 'message'
              continue
            }

            if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim())
            }
          }
        }
      })
      .catch((error) => {
        if (closed || receivedDone) {
          return
        }

        if (!shouldRetry(error) || attempt >= maxRetries) {
          if ((error as { name?: string }).name !== 'AbortError') {
            options.onError?.(error as Error)
          }
          return
        }

        const baseDelay = Math.min(retryBaseDelayMs * Math.pow(2, attempt), retryMaxDelayMs)
        const jitterFactor = 1 + ((Math.random() * 2 - 1) * retryJitterRatio)
        const delay = Math.max(100, Math.round(baseDelay * jitterFactor))
        attempt += 1
        setTimeout(() => {
          if (!canContinue()) {
            closed = true
            activeController?.abort()
            return
          }
          connect()
        }, delay)
      })
  }

  connect()

  return () => {
    closed = true
    activeController?.abort()
  }
}
