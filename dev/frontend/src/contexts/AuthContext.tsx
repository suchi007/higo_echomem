import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  type ReactNode,
} from 'react'
import {
  login as loginApi,
  register as registerApi,
  refreshToken as refreshTokenApi,
  logout as logoutApi,
  getCurrentUser,
  isAuthenticated,
  type LoginRequest,
  type RegisterRequest,
} from '../api'
import { ApiError } from '../api/client'

interface User {
  id: string
  username: string
  email: string
  inviterUserId: string | null
  inviterUsername: string | null
}

interface AuthContextType {
  user: User | null
  isLoggedIn: boolean
  isLoading: boolean
  error: string | null
  login: (data: LoginRequest) => Promise<void>
  register: (data: RegisterRequest) => Promise<void>
  logout: () => void
  clearError: () => void
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

interface AuthProviderProps {
  children: ReactNode
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // 初始化时检查登录状态
  useEffect(() => {
    const initAuth = async () => {
      if (isAuthenticated()) {
        const currentUser = getCurrentUser()
        if (currentUser) {
          setUser(currentUser)
          setIsLoggedIn(true)
        }
      }

      try {
        const refreshed = await refreshTokenApi()
        if (refreshed?.user) {
          setUser(refreshed.user)
          setIsLoggedIn(true)
        }
      } catch {
        setUser(null)
        setIsLoggedIn(false)
      } finally {
        setIsLoading(false)
      }
    }

    void initAuth()
  }, [])

  // 监听 Token 刷新成功事件 - 同步更新状态
  useEffect(() => {
    const handleTokenRefreshed = () => {
      // Token 刷新成功后，重新获取用户信息
      const currentUser = getCurrentUser()
      if (currentUser) {
        setUser(currentUser)
        setIsLoggedIn(true)
      }
    }

    window.addEventListener('auth:tokenRefreshed', handleTokenRefreshed)
    return () => window.removeEventListener('auth:tokenRefreshed', handleTokenRefreshed)
  }, [])

  // 监听 Token 刷新失败事件
  useEffect(() => {
    const handleLogout = () => {
      setUser(null)
      setIsLoggedIn(false)
      setError('登录已过期，请重新登录')

      // 认证超时后跳转到登录页
      const currentPath = window.location.pathname
      if (currentPath !== '/login' && currentPath !== '/register') {
        const redirectTarget = `${currentPath}${window.location.search}${window.location.hash}`
        window.location.href = `/login?redirect=${encodeURIComponent(redirectTarget)}`
      }
    }

    window.addEventListener('auth:logout', handleLogout)
    return () => window.removeEventListener('auth:logout', handleLogout)
  }, [])

  const login = useCallback(async (data: LoginRequest) => {
    setIsLoading(true)
    setError(null)

    try {
      const response = await loginApi(data)
      setUser(response.user)
      setIsLoggedIn(true)
      // 登录成功后派发全局事件，供嵌入 runtime 监听
      window.dispatchEvent(new CustomEvent('auth:login', { detail: { user: response.user } }))
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else {
        setError('登录失败，请稍后重试')
      }
      throw err
    } finally {
      setIsLoading(false)
    }
  }, [])

  const register = useCallback(async (data: RegisterRequest) => {
    setIsLoading(true)
    setError(null)

    try {
      await registerApi(data)

      // 注册后执行登录，建立 Cookie 会话并同步当前用户。
      await loginApi({ username: data.username, password: data.password })
      const currentUser = getCurrentUser()
      if (currentUser) {
        setUser(currentUser)
        setIsLoggedIn(true)
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else {
        setError('注册失败，请稍后重试')
      }
      throw err
    } finally {
      setIsLoading(false)
    }
  }, [])

  const logout = useCallback(() => {
    logoutApi()
    setUser(null)
    setIsLoggedIn(false)
    setError(null)
  }, [])

  const clearError = useCallback(() => {
    setError(null)
  }, [])

  const value: AuthContextType = {
    user,
    isLoggedIn,
    isLoading,
    error,
    login,
    register,
    logout,
    clearError,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
