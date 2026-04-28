/**
 * Cookie 读写工具（用于前端认证存储迁移）
 */

export interface CookieOptions {
  maxAge?: number
  path?: string
  sameSite?: 'Strict' | 'Lax' | 'None'
  secure?: boolean
}

export function getCookie(name: string): string | null {
  if (typeof document === 'undefined') {
    return null
  }

  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = document.cookie.match(new RegExp(`(?:^|; )${escapedName}=([^;]*)`))
  if (!match) {
    return null
  }

  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

export function setCookie(name: string, value: string, options: CookieOptions = {}): void {
  if (typeof document === 'undefined') {
    return
  }

  const segments = [`${name}=${encodeURIComponent(value)}`]
  segments.push(`Path=${options.path || '/'}`)

  if (typeof options.maxAge === 'number' && Number.isFinite(options.maxAge)) {
    segments.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`)
  }

  if (options.sameSite) {
    segments.push(`SameSite=${options.sameSite}`)
  }

  if (options.secure) {
    segments.push('Secure')
  }

  document.cookie = segments.join('; ')
}

export function removeCookie(name: string, path: string = '/'): void {
  setCookie(name, '', { maxAge: 0, path })
}
