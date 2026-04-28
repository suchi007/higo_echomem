import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from '@mui/material/styles'
import CssBaseline from '@mui/material/CssBaseline'
import { BrowserRouter } from 'react-router-dom'
import { theme } from './theme'
import App from './App'
import { AuthProvider } from './contexts/AuthContext'
import appIcon from './assets/icons/higo_dark.ico'
import 'streamdown/styles.css'

const faviconLink = document.querySelector<HTMLLinkElement>("link[rel='icon']")
if (faviconLink) {
  faviconLink.href = appIcon
} else {
  const link = document.createElement('link')
  link.rel = 'icon'
  link.href = appIcon
  document.head.appendChild(link)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ThemeProvider theme={theme}>
          <CssBaseline />
          <App />
        </ThemeProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
