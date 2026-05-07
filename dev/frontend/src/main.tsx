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

function findHorizontalScrollableAncestor(target: EventTarget | null): HTMLElement | null {
  let node = target instanceof HTMLElement ? target : null

  while (node) {
    const style = window.getComputedStyle(node)
    const overflowX = style.overflowX
    const canScroll = (overflowX === 'auto' || overflowX === 'scroll') && node.scrollWidth > node.clientWidth
    if (canScroll) {
      return node
    }
    node = node.parentElement
  }

  return null
}

function installGlobalHorizontalNavigationGuard() {
  let currentHistoryIndex = typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0

  const touchState = {
    startX: 0,
    startY: 0,
    activeScrollable: null as HTMLElement | null,
    startScrollLeft: 0,
  }

  const onWheel = (event: WheelEvent) => {
    if (!event.cancelable || event.ctrlKey || event.metaKey) {
      return
    }

    // Only intercept predominantly horizontal gestures.
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
      return
    }

    const scrollable = findHorizontalScrollableAncestor(event.target)
    if (!scrollable) {
      event.preventDefault()
      return
    }

    const nextLeft = scrollable.scrollLeft + event.deltaX
    const minLeft = 0
    const maxLeft = Math.max(0, scrollable.scrollWidth - scrollable.clientWidth)
    const clampedLeft = Math.min(maxLeft, Math.max(minLeft, nextLeft))

    if (Math.abs(clampedLeft - scrollable.scrollLeft) > 0.5) {
      scrollable.scrollLeft = clampedLeft
    }

    // Always consume horizontal wheel so browser history swipe never fires.
    event.preventDefault()
  }

  const syncCurrentHistoryIndex = () => {
    currentHistoryIndex = typeof window.history.state?.idx === 'number' ? window.history.state.idx : currentHistoryIndex
  }

  const originalPushState = window.history.pushState.bind(window.history)
  const originalReplaceState = window.history.replaceState.bind(window.history)

  window.history.pushState = ((data: unknown, unused: string, url?: string | URL | null) => {
    originalPushState(data, unused, url)
    syncCurrentHistoryIndex()
  }) as History['pushState']

  window.history.replaceState = ((data: unknown, unused: string, url?: string | URL | null) => {
    originalReplaceState(data, unused, url)
    syncCurrentHistoryIndex()
  }) as History['replaceState']

  const onPopState = (event: PopStateEvent) => {
    const nextIndex = typeof event.state?.idx === 'number' ? event.state.idx : null
    if (nextIndex == null) {
      window.history.forward()
      return
    }

    if (nextIndex < currentHistoryIndex) {
      window.history.forward()
      return
    }

    if (nextIndex > currentHistoryIndex) {
      window.history.back()
      return
    }
  }

  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 1) {
      touchState.activeScrollable = null
      return
    }

    const touch = event.touches[0]
    touchState.startX = touch.clientX
    touchState.startY = touch.clientY
    touchState.activeScrollable = findHorizontalScrollableAncestor(event.target)
    touchState.startScrollLeft = touchState.activeScrollable?.scrollLeft || 0
  }

  const onTouchMove = (event: TouchEvent) => {
    if (!event.cancelable || event.touches.length !== 1) {
      return
    }

    const touch = event.touches[0]
    const deltaX = touch.clientX - touchState.startX
    const deltaY = touch.clientY - touchState.startY

    if (Math.abs(deltaX) <= Math.abs(deltaY) || Math.abs(deltaX) < 8) {
      return
    }

    const scrollable = touchState.activeScrollable
    if (!scrollable) {
      event.preventDefault()
      return
    }

    const maxScrollLeft = Math.max(0, scrollable.scrollWidth - scrollable.clientWidth)
    const nextLeft = Math.min(maxScrollLeft, Math.max(0, touchState.startScrollLeft - deltaX))
    scrollable.scrollLeft = nextLeft
    event.preventDefault()
  }

  const onTouchEnd = () => {
    touchState.activeScrollable = null
  }

  window.addEventListener('wheel', onWheel, { capture: true, passive: false })
  window.addEventListener('popstate', onPopState)
  window.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
  window.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })
  window.addEventListener('touchend', onTouchEnd, { capture: true, passive: true })
  window.addEventListener('touchcancel', onTouchEnd, { capture: true, passive: true })
}

const faviconLink = document.querySelector<HTMLLinkElement>("link[rel='icon']")
if (faviconLink) {
  faviconLink.href = appIcon
} else {
  const link = document.createElement('link')
  link.rel = 'icon'
  link.href = appIcon
  document.head.appendChild(link)
}

installGlobalHorizontalNavigationGuard()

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
