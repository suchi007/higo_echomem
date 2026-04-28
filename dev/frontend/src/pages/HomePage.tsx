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

function resolveActiveTab(pathname: string): FeatureTab | 'session' {
  if (pathname.startsWith('/home/sandbox')) {
    return 'sandbox'
  }

  if (pathname.startsWith('/home/global-config')) {
    return 'global-config'
  }

  if (pathname.startsWith('/home/promotion')) {
    return 'promotion'
  }

  return 'session'
}

function HomePage() {
  const navigate = useNavigate()
  const location = useLocation()
  const isSessionRoute = location.pathname.startsWith('/home/session')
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
  const [activeTab, setActiveTab] = useState<FeatureTab | 'session'>(resolveActiveTab(location.pathname))
  const [rightPanelTab, setRightPanelTab] = useState<RightPanelTab>('user')
  const [sessionTitle, setSessionTitle] = useState<string>('新会话')
  const [selectedFocus, setSelectedFocus] = useState<MessageFocus | undefined>(undefined)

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
    setActiveTab(resolveActiveTab(location.pathname))
  }, [location.pathname])

  // 监听 activeSessionId 变化，及时更新标题
  useEffect(() => {
    if (activeTab === 'session') {
      const title = leftSidebarRef.current?.getActiveSessionTitle() || '新会话'
      setSessionTitle(title)
    }
  }, [activeSessionId, activeTab])

  useEffect(() => {
    setSelectedFocus(undefined)
  }, [activeSessionId])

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
    navigate(`/home/${tab}`)
  }, [navigate])

  const handleSessionClick = useCallback((sessionId?: string) => {
    if (sessionId && sessionId !== activeSessionId) {
      window.dispatchEvent(new CustomEvent('session:beforeSwitch', {
        detail: { sessionId },
      }))
    }

    setActiveTab('session')
    if (sessionId) {
      navigate(`/home/session/${sessionId}`)
    } else {
      navigate('/home/session')
    }
  }, [activeSessionId, navigate])

  const handleNewSession = useCallback((session: Session) => {
    window.dispatchEvent(new CustomEvent('session:beforeSwitch', {
      detail: { sessionId: session.id, isNew: true },
    }))

    setActiveTab('session')
    // 导航到带 sessionId 的路由
    navigate(`/home/session/${session.id}`)
  }, [navigate])

  const handleRightPanelTabChange = useCallback((tab: RightPanelTab) => {
    setRightPanelTab(tab)
  }, [])

  return (
    <Box
      sx={{
        display: 'flex',
        minHeight: '100vh',
        height: '100dvh',
        overflow: 'hidden',
      }}
    >
      <LeftSidebar
        ref={leftSidebarRef}
        open={leftSidebarOpen}
        activeTab={activeTab}
        activeSessionId={activeSessionId}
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
        activeTab={rightPanelTab}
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
