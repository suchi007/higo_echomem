/**
 * 认证服务
 * 封装登录/注册/Token刷新等 API 调用
 */

import { post } from '../client'
import {
  clearAuthStorage,
  getAuthUserRaw,
  setAuthUserRaw,
} from '../config'

export interface LoginRequest {
  username: string
  password: string
}

export interface LoginResponse {
  user: {
    id: string
    username: string
    email: string
    inviterUserId: string | null
    inviterUsername: string | null
  }
}

export interface RegisterRequest {
  username: string
  email: string
  password: string
  inviteCode: string
}

export interface RegisterResponse {
  id: string
  username: string
  email: string
}

export interface RefreshTokenResponse {
  user: {
    id: string
    username: string
    email: string
    inviterUserId: string | null
    inviterUsername: string | null
  }
}

/**
 * 用户登录
 */
export async function login(data: LoginRequest): Promise<LoginResponse> {
  const response = await post<LoginResponse>('/auth/login', data)

  setAuthUserRaw(JSON.stringify(response.user))
  
  return response
}

/**
 * 用户注册
 */
export async function register(data: RegisterRequest): Promise<RegisterResponse> {
  return post<RegisterResponse>('/auth/register', data)
}

/**
 * 刷新 Token
 */
export async function refreshToken(): Promise<RefreshTokenResponse | null> {
  try {
    const response = await post<RefreshTokenResponse>('/auth/refresh', {})
    setAuthUserRaw(JSON.stringify(response.user))
    return response
  } catch {
    // 刷新失败，清除登录状态
    logout()
    return null
  }
}

/**
 * 用户登出
 */
export function logout(): void {
  void post<{ success: boolean }>('/auth/logout', {}).catch(() => undefined)
  clearAuthStorage()
}

/**
 * 获取当前用户
 */
export function getCurrentUser(): LoginResponse['user'] | null {
  const userStr = getAuthUserRaw()
  if (userStr) {
    try {
      return JSON.parse(userStr)
    } catch {
      return null
    }
  }
  return null
}

/**
 * 检查是否已登录
 */
export function isAuthenticated(): boolean {
  return !!getAuthUserRaw()
}
