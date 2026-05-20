import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { Box, CircularProgress } from '@mui/material'

interface PrivateRouteProps {
  children: React.ReactNode
}

/**
 * 路由保护组件
 * 未登录用户重定向到登录页
 */
export function PrivateRoute({ children }: PrivateRouteProps) {
  const { isLoggedIn, isLoading } = useAuth()
  const location = useLocation()
  const searchParams = new URLSearchParams(location.search)
  const embedParam = (searchParams.get('embed') || '').toLowerCase()
  const isEmbeddedSessionRoute =
    location.pathname.startsWith('/home/session')
    && (embedParam === '1' || embedParam === 'true')

  // 等待认证状态初始化
  if (isLoading) {
    return (
      <Box
        sx={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #FFFBFE 0%, #FEF7FF 50%, #EADDFF 100%)',
        }}
      >
        <CircularProgress size={48} sx={{ color: '#6750A4' }} />
      </Box>
    )
  }

  // 未登录，重定向到登录页
  if (!isLoggedIn) {
    if (isEmbeddedSessionRoute) {
      return <>{children}</>
    }
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  // 已登录，渲染子组件
  return <>{children}</>
}

export default PrivateRoute
