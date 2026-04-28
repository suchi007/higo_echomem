import { Box, Typography, Button, Container, Stack } from '@mui/material'
import { useNavigate } from 'react-router-dom'

function WelcomePage() {
  const navigate = useNavigate()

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
      <Container maxWidth="sm">
        <Box
          sx={{
            textAlign: 'center',
            py: 8,
          }}
        >
          <Typography
            variant="h1"
            sx={{
              mb: 2,
              background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
              backgroundClip: 'text',
              textFillColor: 'transparent',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            Higo2
          </Typography>
          
          <Typography
            variant="h5"
            color="text.secondary"
            sx={{ mb: 6, fontWeight: 300 }}
          >
            智能对话 · 沙箱管理 · 全局配置
          </Typography>

          <Stack spacing={2} direction="row" justifyContent="center">
            <Button
              variant="contained"
              size="large"
              onClick={() => navigate('/login')}
              sx={{
                minWidth: 120,
                py: 1.5,
                borderRadius: 20,
                background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
                '&:hover': {
                  background: 'linear-gradient(135deg, #7B61B5 0%, #3A1860 100%)',
                },
              }}
            >
              登录
            </Button>
            <Button
              variant="outlined"
              size="large"
              onClick={() => navigate('/register')}
              sx={{
                minWidth: 120,
                py: 1.5,
                borderRadius: 20,
                borderColor: '#6750A4',
                color: '#6750A4',
                '&:hover': {
                  borderColor: '#21005D',
                  backgroundColor: 'rgba(103, 80, 164, 0.04)',
                },
              }}
            >
              注册
            </Button>
          </Stack>
        </Box>
      </Container>
    </Box>
  )
}

export default WelcomePage
