/**
 * 会话服务
 * 封装会话相关的 API 调用
 */

import { get, post, put, del } from '../client'
import type {
  Session,
  SessionsResponse,
  CreateSessionRequest,
  UpdateSessionRequest,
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
