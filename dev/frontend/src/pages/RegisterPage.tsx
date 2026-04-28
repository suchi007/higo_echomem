import { useEffect, useState } from 'react'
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

function RegisterPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { register, error, clearError, isLoading } = useAuth()
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const inviteCodeFromUrl = params.get('inviteCode')
    if (inviteCodeFromUrl) {
      setInviteCode(inviteCodeFromUrl.toUpperCase())
    }
  }, [location.search])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    clearError()
    setValidationError(null)

    // 验证密码
    if (password.length < 6) {
      setValidationError('密码至少需要 6 个字符')
      return
    }

    if (password !== confirmPassword) {
      setValidationError('两次输入的密码不一致')
      return
    }

    try {
      await register({ username, email, password, inviteCode })
      navigate('/home')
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
              创建账户
            </Typography>
            <Typography variant="body1" align="center" color="text.secondary" sx={{ mb: 4 }}>
              开启您的 Higo2 之旅
            </Typography>

            {(error || validationError) && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {error || validationError}
              </Alert>
            )}

            <Box component="form" onSubmit={handleSubmit} autoComplete="on">
              <TextField
                fullWidth
                id="invite-code"
                name="inviteCode"
                label="邀请码"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                margin="normal"
                required
                disabled={isLoading}
                helperText="注册必须填写有效邀请码"
                sx={{
                  '& .MuiOutlinedInput-root': {
                    borderRadius: 2,
                  },
                }}
              />

              <TextField
                fullWidth
                id="username"
                name="username"
                label="用户名"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                margin="normal"
                required
                disabled={isLoading}
                sx={{
                  '& .MuiOutlinedInput-root': {
                    borderRadius: 2,
                  },
                }}
              />
              
              <TextField
                fullWidth
                id="email"
                name="email"
                label="邮箱"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                margin="normal"
                required
                disabled={isLoading}
                sx={{
                  '& .MuiOutlinedInput-root': {
                    borderRadius: 2,
                  },
                }}
              />

              <TextField
                fullWidth
                id="new-password"
                name="newPassword"
                label="密码"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                margin="normal"
                required
                disabled={isLoading}
                helperText="密码至少需要 6 个字符"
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

              <TextField
                fullWidth
                id="confirm-password"
                name="confirmPassword"
                label="确认密码"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                margin="normal"
                required
                disabled={isLoading}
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
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        edge="end"
                        disabled={isLoading}
                      >
                        {showConfirmPassword ? <VisibilityOff /> : <Visibility />}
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
                disabled={isLoading || !username.trim() || !email.trim() || !inviteCode.trim() || !password.trim() || !confirmPassword.trim()}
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
                  '注册'
                )}
              </Button>

              <Box textAlign="center">
                <Typography variant="body2" color="text.secondary">
                  已有账户？{' '}
                  <Link
                    component="button"
                    type="button"
                    onClick={() => navigate('/login')}
                    sx={{ color: '#6750A4', fontWeight: 500 }}
                  >
                    立即登录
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

export default RegisterPage
