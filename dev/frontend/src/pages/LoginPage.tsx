import { useState } from 'react'
import {
  Box,
  Typography,
  TextField,
  Button,
  Container,
  Card,
  CardContent,
  Link,
  InputAdornment,
  IconButton,
  Alert,
  CircularProgress,
} from '@mui/material'
import { useLocation, useNavigate } from 'react-router-dom'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import ArrowBack from '@mui/icons-material/ArrowBack'
import { useAuth } from '../contexts/AuthContext'

function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { login, error, clearError, isLoading } = useAuth()
  const [showPassword, setShowPassword] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const redirectTarget = (() => {
    const currentHost = window.location.hostname.toLowerCase()
    const isAllowedRedirectHost = (host: string) => {
      const normalized = host.toLowerCase()
      return normalized === currentHost || normalized.endsWith(`.${currentHost}`)
    }

    const redirectFromQuery = new URLSearchParams(location.search).get('redirect')
    if (redirectFromQuery) {
      if (redirectFromQuery.startsWith('/')) {
        return { mode: 'internal' as const, value: redirectFromQuery }
      }

      try {
        const candidate = new URL(redirectFromQuery)
        if ((candidate.protocol === 'http:' || candidate.protocol === 'https:') && isAllowedRedirectHost(candidate.hostname)) {
          return { mode: 'external' as const, value: candidate.toString() }
        }
      } catch {
        // ignore invalid redirect query
      }
    }

    const from = location.state as { from?: { pathname?: string; search?: string; hash?: string } } | null
    if (!from?.from?.pathname) {
      return { mode: 'internal' as const, value: '/home' }
    }

    return {
      mode: 'internal' as const,
      value: `${from.from.pathname}${from.from.search ?? ''}${from.from.hash ?? ''}`,
    }
  })()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    clearError()

    try {
      await login({ username, password })
      if (redirectTarget.mode === 'external') {
        window.location.assign(redirectTarget.value)
        return
      }
      navigate(redirectTarget.value, { replace: true })
    } catch {
      // 错误已在 AuthContext 中处理
    }
  }

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #FFFBFE 0%, #FEF7FF 50%, #EADDFF 100%)',
        p: 2,
      }}
    >
      <Container maxWidth="sm">
        <Button
          startIcon={<ArrowBack />}
          onClick={() => navigate('/')}
          sx={{ mb: 2, color: '#6750A4' }}
        >
          返回
        </Button>
        
        <Card elevation={0} sx={{ borderRadius: 3 }}>
          <CardContent sx={{ p: 4 }}>
            <Typography variant="h4" align="center" sx={{ mb: 1, color: '#21005D' }}>
              欢迎回来
            </Typography>
            <Typography variant="body1" align="center" color="text.secondary" sx={{ mb: 4 }}>
              登录您的 Higo2 账户
            </Typography>

            {error && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {error}
              </Alert>
            )}

            <Box
              component="form"
              id="login-form"
              name="login"
              method="post"
              action="/login"
              onSubmit={handleSubmit}
              autoComplete="on"
            >
              <TextField
                fullWidth
                id="username"
                name="username"
                label="用户名"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                margin="normal"
                required
                inputProps={{
                  autoCapitalize: 'none',
                  autoCorrect: 'off',
                  spellCheck: false,
                }}
                sx={{
                  '& .MuiOutlinedInput-root': {
                    borderRadius: 2,
                  },
                }}
              />
              
              <TextField
                fullWidth
                id="password"
                name="password"
                label="密码"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                margin="normal"
                required
                sx={{
                  '& .MuiOutlinedInput-root': {
                    borderRadius: 2,
                  },
                  '& input::-ms-reveal, & input::-ms-clear': {
                    display: 'none',
                  },
                  '& input::-webkit-credentials-auto-fill-button': {
                    visibility: 'hidden',
                    display: 'none',
                    pointerEvents: 'none',
                  },
                }}
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton
                        onClick={() => setShowPassword(!showPassword)}
                        edge="end"
                        disabled={isLoading}
                      >
                        {showPassword ? <VisibilityOff /> : <Visibility />}
                      </IconButton>
                    </InputAdornment>
                  ),
                }}
              />

              <Button
                type="submit"
                fullWidth
                variant="contained"
                size="large"
                disabled={isLoading || !username.trim() || !password.trim()}
                sx={{
                  mt: 3,
                  mb: 2,
                  py: 1.5,
                  borderRadius: 20,
                  background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
                  '&:hover': {
                    background: 'linear-gradient(135deg, #7B61B5 0%, #3A1860 100%)',
                  },
                  '&:disabled': {
                    background: 'rgba(103, 80, 164, 0.5)',
                  },
                }}
              >
                {isLoading ? (
                  <CircularProgress size={24} color="inherit" />
                ) : (
                  '登录'
                )}
              </Button>

              <Box textAlign="center">
                <Typography variant="body2" color="text.secondary">
                  还没有账户？{' '}
                  <Link
                    component="button"
                    type="button"
                    onClick={() => navigate('/register')}
                    sx={{ color: '#6750A4', fontWeight: 500 }}
                  >
                    立即注册
                  </Link>
                </Typography>
              </Box>
            </Box>
          </CardContent>
        </Card>
      </Container>
    </Box>
  )
}

export default LoginPage
