import { memo, useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { Box, useMediaQuery, useTheme } from '@mui/material'
import { Routes, Route, useNavigate, useLocation } from 'react-router-dom'
import LeftSidebar, { type LeftSidebarRef } from '../components/LeftSidebar'
import RightSidebar from '../components/RightSidebar'
import TitleBar from '../components/TitleBar'
import SessionPage from './features/SessionPage'
import SandboxPage from './features/SandboxPage'
import GlobalConfigPage from './features/GlobalConfigPage'
import PromotionPage from './features/PromotionPage'
import { createEmbedEnvelope, isEmbedEnvelope } from '../features/embed-sdk/protocol'
import HomeEmbedRuntime from '../features/embed-sdk/HomeEmbedRuntime'
import type { FeatureTab, RightPanelTab } from '../types'
import type { Session } from '../api'
import type { MessageFocus } from '../types/message'

type RightSidebarMode = 'closed' | 'level1' | 'level2'

const LEFT_SIDEBAR_WIDTH = 280
const RIGHT_SIDEBAR_LEVEL1_WIDTH = 320
const LEVEL2_CHAT_PANEL_WIDTH = 420
const LAYOUT_SAFETY_GAP = 40
const LEVEL2_MIN_VIEWPORT_WIDTH =
  LEFT_SIDEBAR_WIDTH + RIGHT_SIDEBAR_LEVEL1_WIDTH + LEVEL2_CHAT_PANEL_WIDTH + LAYOUT_SAFETY_GAP

const parseEnvBoolean = (value: unknown, defaultValue = false): boolean => {
  if (value == null) {
    return defaultValue
  }
  const normalized = String(value).trim().toLowerCase()
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on'
}

const HomeRoutes = memo(function HomeRoutes() {
  return (
    <Routes>
      <Route path="/" element={<SessionPage />} />
      <Route path="/session" element={<SessionPage />} />
      <Route path="/session/:sessionId" element={<SessionPage />} />
      <Route path="/sandbox" element={<SandboxPage />} />
      <Route path="/global-config" element={<GlobalConfigPage />} />
      <Route path="/promotion" element={<PromotionPage />} />
    </Routes>
  )
})

function resolveActiveTab(pathname: string, routeBase: '/home'): FeatureTab | 'session' {
  if (pathname.startsWith(`${routeBase}/sandbox`)) {
    return 'sandbox'
  }

  if (pathname.startsWith(`${routeBase}/global-config`)) {
    return 'global-config'
  }

  if (pathname.startsWith(`${routeBase}/promotion`)) {
    return 'promotion'
  }

  return 'session'
}

function HomePage() {
  const navigate = useNavigate()
  const location = useLocation()
  const routeBase: '/home' = '/home'
  const queryEmbedMode = useMemo(() => {
    const params = new URLSearchParams(location.search)
    const embedParam = (params.get('embed') || '').toLowerCase()
    return embedParam === '1' || embedParam === 'true'
  }, [location.search])
  const [embedMode, setEmbedMode] = useState<boolean>(queryEmbedMode)

  useEffect(() => {
    const inIframe = window.parent !== window

    // Not embedded context.
    if (!inIframe) {
      setEmbedMode(false)
      return
    }

    // Embedded iframe is considered embed mode even without URL flags.
    setEmbedMode(true)

    const probe = createEmbedEnvelope('HIGO_FRAME_EMBED_PROBE', {
      probeAt: Date.now(),
    })

    const handleProbeAck = (event: MessageEvent<unknown>) => {
      if (!isEmbedEnvelope(event.data) || event.data.type !== 'HIGO_PARENT_EMBED_ACK') {
        return
      }

      ;(window as Window & { __higoEmbedParentOrigin?: string }).__higoEmbedParentOrigin = event.origin
      setEmbedMode(true)
    }

    window.addEventListener('message', handleProbeAck)
    window.parent.postMessage(probe, '*')

    return () => {
      window.removeEventListener('message', handleProbeAck)
    }
  }, [queryEmbedMode])

  useEffect(() => {
    if (window.parent === window) {
      setEmbedMode(queryEmbedMode)
    }
  }, [queryEmbedMode])

  const embedQueryString = useMemo(() => (embedMode ? location.search : ''), [embedMode, location.search])
  const isSessionRoute = location.pathname.startsWith(`${routeBase}/session`)
  const leftSidebarRef = useRef<LeftSidebarRef>(null)
  
  // 从当前路径解析 sessionId
  const activeSessionId = useMemo(() => {
    const match = location.pathname.match(/\/session\/([^/]+)$/)
    return match ? match[1] : undefined
  }, [location.pathname])
  const theme = useTheme()
  const isTablet = useMediaQuery(theme.breakpoints.down('lg'))
  const isMobile = useMediaQuery(theme.breakpoints.down('md'))
  const canLevel2 = useMediaQuery(`(min-width:${LEVEL2_MIN_VIEWPORT_WIDTH}px)`)

  const [leftSidebarUserOpen, setLeftSidebarUserOpen] = useState(!isTablet)
  const [rightSidebarMode, setRightSidebarMode] = useState<RightSidebarMode>(isMobile ? 'closed' : 'level1')
  const [activeTab, setActiveTab] = useState<FeatureTab | 'session'>(resolveActiveTab(location.pathname, routeBase))
  const [rightPanelTab, setRightPanelTab] = useState<RightPanelTab>('user')
  const [sessionTitle, setSessionTitle] = useState<string>('新会话')
  const [activeContextPath, setActiveContextPath] = useState('/')
  const [selectedFocus, setSelectedFocus] = useState<MessageFocus | undefined>(undefined)
  const memoryEngineConfigEnabled = parseEnvBoolean(
    import.meta.env.VITE_SESSION_MEMORY_ENGINE_SETTINGS_ENABLED,
    false,
  )

  const rightSidebarOpen = rightSidebarMode !== 'closed'
  const leftSidebarOpen = leftSidebarUserOpen
  const leftSidebarVariant = isTablet || rightSidebarMode === 'level2' ? 'temporary' : 'persistent'
  const rightSidebarWidth =
    rightSidebarMode === 'level2'
      ? `calc(100vw - ${LEVEL2_CHAT_PANEL_WIDTH}px)`
      : RIGHT_SIDEBAR_LEVEL1_WIDTH

  // 屏幕尺寸变化时自动调整侧边栏状态
  useEffect(() => {
    setLeftSidebarUserOpen(!isTablet)
    setRightSidebarMode(isMobile ? 'closed' : 'level1')
  }, [isTablet, isMobile])

  useEffect(() => {
    if (!canLevel2) {
      setRightSidebarMode((prev) => (prev === 'level2' ? 'level1' : prev))
    }
  }, [canLevel2])

  useEffect(() => {
    if (rightSidebarMode === 'level2') {
      // Entering level2 always starts with collapsed floating drawer.
      setLeftSidebarUserOpen(false)
    }
  }, [rightSidebarMode])

  useEffect(() => {
    setActiveTab(resolveActiveTab(location.pathname, routeBase))
  }, [location.pathname, routeBase])

  // 监听 activeSessionId 变化，及时更新标题
  useEffect(() => {
    if (activeTab === 'session') {
      const title = leftSidebarRef.current?.getActiveSessionTitle() || '新会话'
      setSessionTitle(title)
    }
  }, [activeSessionId, activeTab])

  useEffect(() => {
    setSelectedFocus(undefined)
    setActiveContextPath('/')
  }, [activeSessionId])

  useEffect(() => {
    if (!memoryEngineConfigEnabled && rightPanelTab === 'config') {
      setRightPanelTab('user')
    }
  }, [memoryEngineConfigEnabled, rightPanelTab])

  useEffect(() => {
    const handleContextStateChanged = (event: Event) => {
      if (activeTab !== 'session') {
        return
      }

      const detail = (event as CustomEvent<{ sessionId?: string; activeContextPath?: string }>).detail
      if (!detail?.sessionId || !activeSessionId || detail.sessionId !== activeSessionId) {
        return
      }

      setActiveContextPath(detail.activeContextPath || '/')
    }

    window.addEventListener('session:contextStateChanged', handleContextStateChanged)
    return () => {
      window.removeEventListener('session:contextStateChanged', handleContextStateChanged)
    }
  }, [activeSessionId, activeTab])

  // 监听会话标题变化事件（Sidebar 中标题被修改时）
  useEffect(() => {
    const handleTitleChange = (event: CustomEvent<{ title: string }>) => {
      if (activeTab === 'session') {
        setSessionTitle(event.detail.title)
      }
    }
    window.addEventListener('session:activeTitleChanged', handleTitleChange as EventListener)
    return () => {
      window.removeEventListener('session:activeTitleChanged', handleTitleChange as EventListener)
    }
  }, [activeTab])

  useEffect(() => {
    const handleFocusEvent = (event: Event) => {
      if (activeTab !== 'session') {
        return
      }

      const detail = (event as CustomEvent<{ sessionId?: string; focus?: MessageFocus; present?: boolean }>).detail
      if (!detail?.focus) {
        return
      }

      if (detail.sessionId && activeSessionId && detail.sessionId !== activeSessionId) {
        return
      }

      setSelectedFocus(detail.focus)

      const shouldPresent =
        event.type === 'session:focusLoaded'
          ? detail.present === true
          : true

      if (shouldPresent) {
        setRightPanelTab('focus')
        setRightSidebarMode((prev) => (prev === 'closed' ? 'level1' : prev))
      }
    }

    window.addEventListener('session:focusDetected', handleFocusEvent)
    window.addEventListener('session:focusLoaded', handleFocusEvent)
    window.addEventListener('session:focusSelect', handleFocusEvent)

    return () => {
      window.removeEventListener('session:focusDetected', handleFocusEvent)
      window.removeEventListener('session:focusLoaded', handleFocusEvent)
      window.removeEventListener('session:focusSelect', handleFocusEvent)
    }
  }, [activeSessionId, activeTab])

  const toggleLeftSidebar = useCallback(() => {
    setLeftSidebarUserOpen((prev) => !prev)
  }, [])

  const toggleRightSidebar = useCallback(() => {
    setRightSidebarMode((prev) => (prev === 'closed' ? 'level1' : 'closed'))
  }, [])

  const expandRightSidebar = useCallback(() => {
    setRightSidebarMode((prev) => {
      if (prev === 'closed') {
        return 'level1'
      }
      if (prev === 'level1' && canLevel2) {
        return 'level2'
      }
      return prev
    })
  }, [canLevel2])

  const collapseRightSidebar = useCallback(() => {
    setRightSidebarMode((prev) => {
      if (prev === 'level2') {
        return 'level1'
      }
      if (prev === 'level1') {
        return 'closed'
      }
      return prev
    })
  }, [])

  const handleCloseLeftSidebar = useCallback(() => {
    setLeftSidebarUserOpen(false)
  }, [])

  const handleCloseRightSidebar = useCallback(() => {
    setRightSidebarMode('closed')
  }, [])

  const handleTabChange = useCallback((tab: FeatureTab) => {
    setActiveTab(tab)
    navigate(`${routeBase}/${tab}${embedQueryString}`)
  }, [embedQueryString, navigate, routeBase])

  const handleSessionClick = useCallback((sessionId?: string) => {
    if (sessionId && sessionId !== activeSessionId) {
      window.dispatchEvent(new CustomEvent('session:beforeSwitch', {
        detail: { sessionId },
      }))
    }

    setActiveTab('session')
    if (sessionId) {
      navigate(`${routeBase}/session/${sessionId}${embedQueryString}`)
    } else {
      navigate(`${routeBase}/session${embedQueryString}`)
    }
  }, [activeSessionId, embedQueryString, navigate, routeBase])

  const handleNewSession = useCallback((session: Session) => {
    window.dispatchEvent(new CustomEvent('session:beforeSwitch', {
      detail: { sessionId: session.id, isNew: true },
    }))

    setActiveTab('session')
    // 导航到带 sessionId 的路由
    navigate(`${routeBase}/session/${session.id}${embedQueryString}`)
  }, [embedQueryString, navigate, routeBase])

  const handleRightPanelTabChange = useCallback((tab: RightPanelTab) => {
    setRightPanelTab(tab)
  }, [])

  const handleResetContextPath = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent('session:contextSelect', {
        detail: { contextPath: '/' },
      }),
    )
  }, [])

  const handleEmbedNavigateToSession = useCallback((sessionId: string) => {
    if (!sessionId || sessionId === activeSessionId) {
      return
    }

    window.dispatchEvent(new CustomEvent('session:beforeSwitch', {
      detail: { sessionId },
    }))

    setActiveTab('session')
    navigate(`${routeBase}/session/${sessionId}${embedQueryString}`, { replace: true })
  }, [activeSessionId, embedQueryString, navigate, routeBase])

  return (
    <Box
      sx={{
        display: 'flex',
        minHeight: '100vh',
        height: '100dvh',
        overflow: 'hidden',
      }}
    >
      <HomeEmbedRuntime
        enabled={embedMode}
        activeSessionId={activeSessionId}
        navigateToSession={handleEmbedNavigateToSession}
      />

      <LeftSidebar
        ref={leftSidebarRef}
        open={leftSidebarOpen}
        activeTab={activeTab}
        activeSessionId={activeSessionId}
        showGlobalMenu={!embedMode}
        onTabChange={handleTabChange}
        onSessionClick={handleSessionClick}
        onNewSession={handleNewSession}
        onClose={handleCloseLeftSidebar}
        variant={leftSidebarVariant}
      />
      
      <Box
        sx={{
          flex: 1,
          minWidth: rightSidebarMode === 'level2' ? `${LEVEL2_CHAT_PANEL_WIDTH}px` : 0,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <TitleBar
          title={getTitle(activeTab, sessionTitle)}
          contextPath={activeTab === 'session' ? activeContextPath : undefined}
          onResetContextPath={handleResetContextPath}
          hideLeftToggle={false}
          leftSidebarOpen={leftSidebarOpen}
          leftSidebarFloating={rightSidebarMode === 'level2'}
          rightSidebarMode={rightSidebarMode}
          canSecondExpand={canLevel2 && !isMobile}
          onToggleLeftSidebar={toggleLeftSidebar}
          onToggleRightSidebar={toggleRightSidebar}
          onExpandRightSidebar={expandRightSidebar}
          onCollapseRightSidebar={collapseRightSidebar}
        />
        
        <Box sx={{ flex: 1, minHeight: 0, overflow: isSessionRoute ? 'hidden' : 'auto', p: 3 }}>
          <HomeRoutes />
        </Box>
      </Box>
      
      <RightSidebar
        open={rightSidebarOpen}
        width={rightSidebarWidth}
        activeSessionId={activeSessionId}
        activeTab={rightPanelTab}
        memoryEngineConfigEnabled={memoryEngineConfigEnabled}
        focus={selectedFocus}
        onTabChange={handleRightPanelTabChange}
        onClose={handleCloseRightSidebar}
        variant={isMobile ? 'temporary' : 'persistent'}
      />
    </Box>
  )
}

function getTitle(tab: FeatureTab | 'session', sessionTitle: string): string {
  switch (tab) {
    case 'session':
      return sessionTitle
    case 'sandbox':
      return '沙箱管理'
    case 'global-config':
      return '全局配置'
    case 'promotion':
      return '分享与推广'
    default:
      return ''
  }
}

export default HomePage
