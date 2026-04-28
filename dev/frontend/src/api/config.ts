/**
 * API 配置
 */

import { getCookie, removeCookie, setCookie } from './cookie-auth'

// 统一同源 API 前缀，避免浏览器直接访问 localhost 触发 CORS/PNA
export const API_URL = '/api'

const USER_KEY = 'user'

const ACCESS_TOKEN_COOKIE = 'access_token'
const CSRF_TOKEN_COOKIE = 'csrf_token'
const USER_COOKIE = 'auth_user'

const IS_HTTPS = typeof window !== 'undefined' && window.location.protocol === 'https:'

const COOKIE_OPTIONS = {
  path: '/',
  sameSite: 'Lax' as const,
  secure: IS_HTTPS,
}

const USER_MAX_AGE = 7 * 24 * 60 * 60

export const getAuthToken = (): string | null => {
  // access_token is now HttpOnly cookie and should not be readable by JS.
  return null
}

export const ensureAuthCookieFromStorage = (): void => {
  // No-op after switching to server-managed HttpOnly auth cookies.
}

export const setAuthToken = (token: string): void => {
  void token
}

export const removeAuthToken = (): void => {
  removeCookie(ACCESS_TOKEN_COOKIE)
}

export const getRefreshToken = (): string | null => {
  // refresh_token is now HttpOnly cookie and should not be readable by JS.
  return null
}

export const setRefreshToken = (token: string): void => {
  void token
}

export const removeRefreshToken = (): void => {
  removeCookie('refresh_token')
}

export const getCsrfToken = (): string | null => {
  return getCookie(CSRF_TOKEN_COOKIE)
}

export const getAuthUserRaw = (): string | null => {
  return getCookie(USER_COOKIE) || localStorage.getItem(USER_KEY)
}

export const setAuthUserRaw = (user: string): void => {
  setCookie(USER_COOKIE, user, {
    ...COOKIE_OPTIONS,
    maxAge: USER_MAX_AGE,
  })
  localStorage.setItem(USER_KEY, user)
}

export const removeAuthUser = (): void => {
  removeCookie(USER_COOKIE)
  localStorage.removeItem(USER_KEY)
}

export const clearAuthStorage = (): void => {
  removeAuthToken()
  removeRefreshToken()
  removeAuthUser()
}
