/**
 * 会话服务
 * 封装会话相关的 API 调用
 */

import { get, post, put, del } from '../client'
import { requestSSE } from '../client'
import type {
  Session,
  SessionsResponse,
  CreateSessionRequest,
  UpdateSessionRequest,
  SessionContextPathsResponse,
  SessionContextPathItem,
  SessionMemoryEngineConfig,
  SessionMemoryEngineCallLogsResponse,
  SessionMemoryEngineErrorLogsResponse,
  PrimaryModelLastRequestPreviewResponse,
  UpdateSessionMemoryEngineRequest,
  TestSessionMemoryEngineRequest,
  TestSessionMemoryEngineResponse,
} from '../types'

/**
 * 获取会话列表
 */
export function getSessions(params?: {
  favorite?: boolean
  limit?: number
  offset?: number
}): Promise<SessionsResponse> {
  return get<SessionsResponse>('/sessions', params)
}

/**
 * 创建会话
 */
export function createSession(data: CreateSessionRequest): Promise<Session> {
  return post<Session>('/sessions', data)
}

/**
 * 获取单个会话详情
 */
export function getSession(sessionId: string): Promise<Session> {
  return get<Session>(`/sessions/${sessionId}`)
}

/**
 * 更新会话
 */
export function updateSession(
  sessionId: string,
  data: UpdateSessionRequest
): Promise<void> {
  return put<void>(`/sessions/${sessionId}`, data)
}

/**
 * 删除会话
 */
export function deleteSession(sessionId: string): Promise<void> {
  return del(`/sessions/${sessionId}`)
}

/**
 * 切换收藏状态
 */
export function toggleFavorite(
  sessionId: string,
  isFavorite: boolean
): Promise<{ id: string; isFavorite: boolean }> {
  return put<{ id: string; isFavorite: boolean }>(
    `/sessions/${sessionId}/favorite`,
    { isFavorite }
  )
}

/**
 * 获取会话上下文路径列表
 */
export function getSessionContextPaths(sessionId: string): Promise<SessionContextPathsResponse> {
  return get<SessionContextPathsResponse>(`/sessions/${sessionId}/context-paths`)
}

/**
 * 获取会话自定义记忆引擎配置
 */
export function getSessionMemoryEngineConfig(sessionId: string): Promise<SessionMemoryEngineConfig> {
  return get<SessionMemoryEngineConfig>(`/sessions/${sessionId}/memory-engine`)
}

/**
 * 更新会话自定义记忆引擎配置
 */
export function updateSessionMemoryEngineConfig(
  sessionId: string,
  data: UpdateSessionMemoryEngineRequest,
): Promise<SessionMemoryEngineConfig> {
  return put<SessionMemoryEngineConfig>(`/sessions/${sessionId}/memory-engine`, data)
}

/**
 * 测试会话自定义记忆引擎 endpoint
 */
export function testSessionMemoryEngine(
  sessionId: string,
  data: TestSessionMemoryEngineRequest,
): Promise<TestSessionMemoryEngineResponse> {
  return post<TestSessionMemoryEngineResponse>(`/sessions/${sessionId}/memory-engine/test`, data)
}

/**
 * 获取会话自定义记忆引擎最近调用错误日志
 */
export function getSessionMemoryEngineRecentErrors(
  sessionId: string,
  limit = 10,
): Promise<SessionMemoryEngineErrorLogsResponse> {
  return get<SessionMemoryEngineErrorLogsResponse>(`/sessions/${sessionId}/memory-engine/errors`, { limit })
}

/**
 * 获取会话自定义记忆引擎最近调用日志（包含 success/error/skipped）
 */
export function getSessionMemoryEngineRecentCalls(
  sessionId: string,
  limit = 10,
): Promise<SessionMemoryEngineCallLogsResponse> {
  return get<SessionMemoryEngineCallLogsResponse>(`/sessions/${sessionId}/memory-engine/calls`, { limit })
}

/**
 * 获取当前 context_path 最近一次发给 primary 模型的完整请求
 */
export function getPrimaryModelLastRequestPreview(
  sessionId: string,
  contextPath: string,
): Promise<PrimaryModelLastRequestPreviewResponse> {
  return get<PrimaryModelLastRequestPreviewResponse>(`/sessions/${sessionId}/primary-model/last-request`, {
    contextPath,
  })
}

interface SessionContextSnapshotEvent {
  event_index: number
  items: SessionContextPathItem[]
  defaultContextPath: string
}

interface SessionContextUpsertEvent {
  event_index: number
  item: SessionContextPathItem
}

interface SessionContextRemoveEvent {
  event_index: number
  contextPath: string
}

interface SessionContextHeartbeatEvent {
  event_index: number
  ts: number
}

interface SessionTitleUpdatedEvent {
  event_index: number
  title: string
}

export interface EmbeddedToolInvocationEvent {
  event_index: number
  session_id: string
  context_path: string
  seq: number
  sub_seq: number
  call_id: string
  tool_name: string
  args: unknown
}

interface SessionEventsEnvelope {
  eventType?: string
}

export interface SessionContextWatchOptions {
  lastEventId?: number
  includeSnapshot?: boolean
  onSnapshot: (event: SessionContextSnapshotEvent) => void
  onUpsert: (event: SessionContextUpsertEvent) => void
  onRemove: (event: SessionContextRemoveEvent) => void
  onHeartbeat?: (event: SessionContextHeartbeatEvent) => void
  onError?: (error: Error) => void
}

export interface SessionEventsWatchOptions {
  lastEventId?: number
  includeSnapshot?: boolean
  onContextSnapshot?: (event: SessionContextSnapshotEvent) => void
  onContextUpsert?: (event: SessionContextUpsertEvent) => void
  onContextRemove?: (event: SessionContextRemoveEvent) => void
  onSessionTitleUpdated?: (event: SessionTitleUpdatedEvent) => void
  onInvoke?: (event: EmbeddedToolInvocationEvent) => void
  onHeartbeat?: (event: SessionContextHeartbeatEvent) => void
  onError?: (error: Error) => void
}

/**
 * 订阅 session 级统一事件（context-path + embedded tool invoke）
 */
export function watchSessionEvents(
  sessionId: string,
  options: SessionEventsWatchOptions,
): () => void {
  return requestSSE(
    `/sessions/${sessionId}/session-events`,
    {
      include_snapshot: options.includeSnapshot === false ? 0 : 1,
    },
    {
      lastEventId: options.lastEventId ?? -1,
      maxRetries: 20,
      onMessage: (raw) => {
        const event = raw as SessionEventsEnvelope
        switch (event.eventType) {
          case 'context_snapshot':
            options.onContextSnapshot?.(raw as SessionContextSnapshotEvent)
            break
          case 'context_upsert':
            options.onContextUpsert?.(raw as SessionContextUpsertEvent)
            break
          case 'context_remove':
            options.onContextRemove?.(raw as SessionContextRemoveEvent)
            break
          case 'session_title_updated':
            options.onSessionTitleUpdated?.(raw as SessionTitleUpdatedEvent)
            break
          case 'invoke':
            options.onInvoke?.(raw as EmbeddedToolInvocationEvent)
            break
          case 'heartbeat':
            options.onHeartbeat?.(raw as SessionContextHeartbeatEvent)
            break
          default:
            break
        }
      },
      onError: options.onError,
    },
  )
}

/**
 * 订阅 session 级 context_path 变化（SSE）
 */
export function watchSessionContextPaths(
  sessionId: string,
  options: SessionContextWatchOptions,
): () => void {
  return watchSessionEvents(sessionId, {
    lastEventId: options.lastEventId,
    includeSnapshot: options.includeSnapshot,
    onContextSnapshot: options.onSnapshot,
    onContextUpsert: options.onUpsert,
    onContextRemove: options.onRemove,
    onHeartbeat: options.onHeartbeat,
    onError: options.onError,
  })
}
