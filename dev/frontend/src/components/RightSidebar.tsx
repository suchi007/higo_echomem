import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  Box,
  Collapse,
  Drawer,
  Tabs,
  Tab,
  Typography,
  Avatar,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Paper,
  IconButton,
  Button,
  Divider,
  TextField,
  Alert,
  CircularProgress,
  Switch,
  FormControlLabel,
} from '@mui/material'
import Person from '@mui/icons-material/Person'
import CenterFocusStrong from '@mui/icons-material/CenterFocusStrong'
import AccountTree from '@mui/icons-material/AccountTree'
import DeviceHub from '@mui/icons-material/DeviceHub'
import SettingsSuggest from '@mui/icons-material/SettingsSuggest'
import Hub from '@mui/icons-material/Hub'
import Close from '@mui/icons-material/Close'
import Logout from '@mui/icons-material/Logout'
import ExpandMore from '@mui/icons-material/ExpandMore'
import ExpandLess from '@mui/icons-material/ExpandLess'
import type { RightPanelTab } from '../types'
import type { MessageFocus } from '../types/message'
import type { SessionContextPathItem } from '../api'
import { getConnectedObjects } from '../api'
import {
  getSessionMemoryEngineRecentCalls,
  getSessionMemoryEngineConfig,
  getPrimaryModelLastRequestPreview,
  updateSessionMemoryEngineConfig,
  testSessionMemoryEngine,
} from '../api'
import type { ConnectedObject } from '../api'
import type { PrimaryModelLastRequestPreview, SessionMemoryEngineCallLog } from '../api'
import { useAuth } from '../contexts/AuthContext'
import { useNavigate } from 'react-router-dom'
import { FocusPanel } from './FocusPanel'
import { FilePreviewDialog } from './link-dialogs/FilePreviewDialog'

const DRAWER_WIDTH = 320

interface SessionContextPanelState {
  sessionId?: string
  activeContextPath: string
  defaultContextPath: string
  items: SessionContextPathItem[]
  loading: boolean
}

interface RightSidebarProps {
  open: boolean
  width?: number | string
  activeSessionId?: string
  activeTab: RightPanelTab
  memoryEngineConfigEnabled?: boolean
  focus?: MessageFocus
  onTabChange: (tab: RightPanelTab) => void
  onClose?: () => void
  variant?: 'persistent' | 'temporary'
}

const MIN_PANEL_WIDTH = 280
const MAX_PANEL_WIDTH_RATIO = 0.85

function RightSidebar({
  open,
  width,
  activeSessionId,
  activeTab,
  memoryEngineConfigEnabled = false,
  focus,
  onTabChange,
  onClose,
  variant,
}: RightSidebarProps) {
  const baseWidth = typeof width === 'number' ? width : DRAWER_WIDTH
  const [panelWidth, setPanelWidth] = useState<number>(baseWidth)
  const isResizing = useRef(false)
  const startX = useRef(0)
  const startWidth = useRef(0)
  const handleMouseMoveRef = useRef<((e: MouseEvent) => void) | undefined>(undefined)
  const handleMouseUpRef = useRef<(() => void) | undefined>(undefined)

  useEffect(() => {
    if (typeof width === 'number') {
      setPanelWidth(width)
    }
  }, [width])

  const handleResizeMouseDown = (e: React.MouseEvent) => {
    if (typeof width !== 'number') return
    isResizing.current = true
    startX.current = e.clientX
    startWidth.current = panelWidth

    handleMouseMoveRef.current = (e: MouseEvent) => {
      if (!isResizing.current) return
      const delta = startX.current - e.clientX
      const maxW = window.innerWidth * MAX_PANEL_WIDTH_RATIO
      const newWidth = Math.max(MIN_PANEL_WIDTH, Math.min(maxW, startWidth.current + delta))
      setPanelWidth(newWidth)
    }

    handleMouseUpRef.current = () => {
      isResizing.current = false
      if (handleMouseMoveRef.current) {
        document.removeEventListener('mousemove', handleMouseMoveRef.current)
      }
      if (handleMouseUpRef.current) {
        document.removeEventListener('mouseup', handleMouseUpRef.current)
      }
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }

    document.addEventListener('mousemove', handleMouseMoveRef.current)
    document.addEventListener('mouseup', handleMouseUpRef.current)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  const drawerWidth = typeof width === 'number' ? panelWidth : width
  const tabsRef = useRef<HTMLDivElement | null>(null)
  const [focusMaximized, setFocusMaximized] = useState(false)
  const [contextState, setContextState] = useState<SessionContextPanelState>({
    sessionId: undefined,
    activeContextPath: '/',
    defaultContextPath: '/',
    items: [],
    loading: false,
  })

  useEffect(() => {
    const handleContextStateChanged = (event: Event) => {
      const detail = (event as CustomEvent<SessionContextPanelState>).detail
      if (!detail) return
      setContextState(detail)
    }

    window.addEventListener('session:contextStateChanged', handleContextStateChanged)
    return () => {
      window.removeEventListener('session:contextStateChanged', handleContextStateChanged)
    }
  }, [])




  const handleSelectContextPath = (contextPath: string) => {
    window.dispatchEvent(
      new CustomEvent('session:contextSelect', {
        detail: { contextPath },
      }),
    )
  }

  const renderPanel = () => {
    switch (activeTab) {
      case 'user':
        return <UserPanel />
      case 'focus':
        return <FocusPanel focus={focus} compact={focusMaximized} />
      case 'context':
        return (
          <ContextPathPanel
            state={contextState}
            onSelect={handleSelectContextPath}
          />
        )
      case 'objects':
        return <ConnectedObjectsPanel />
      case 'config':
        return memoryEngineConfigEnabled
          ? <SessionMemoryEnginePanel sessionId={activeSessionId} contextPath={contextState.activeContextPath} />
          : <UserPanel />
      case 'graph':
        return (
          <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex' }}>
            <Box
              component="iframe"
              src="/graph-memory.html"
              title="图记忆 3D 可视化"
              sx={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
            />
          </Box>
        )
      default:
        return null
    }
  }

  const getPanelTitle = () => {
    switch (activeTab) {
      case 'user':
        return '用户信息'
      case 'focus':
        return focusMaximized
          ? (focus?.title?.trim() || '聚焦')
          : '聚焦'
      case 'context':
        return '上下文'
      case 'objects':
        return '连接对象'
      case 'config':
        return memoryEngineConfigEnabled ? '会话配置' : '用户信息'
      case 'graph':
        return '图记忆'
      default:
        return '工具面板'
    }
  }

  const hideTabStrip = activeTab === 'focus' && focusMaximized

  const drawerContent = (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>
      {/* Resize handle */}
      {typeof width === 'number' && (
        <Box
          onMouseDown={handleResizeMouseDown}
          sx={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: 6,
            cursor: 'col-resize',
            zIndex: 10,
            transition: 'background-color 0.15s',
            '&:hover': {
              backgroundColor: 'rgba(103, 80, 164, 0.25)',
            },
          }}
        />
      )}
      {/* 标题栏 - 显示当前面板标题 */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: variant === 'temporary' ? 'space-between' : 'center',
          px: 2,
          py: 1.5,
          borderBottom: '1px solid',
          borderColor: 'divider',
          backgroundColor: 'background.paper',
          height: '64px',
          boxSizing: 'border-box',
          position: 'relative',
        }}
      >
        <Typography
          variant="h6"
          sx={{ fontWeight: 500, color: '#21005D', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          title={getPanelTitle()}
        >
          {getPanelTitle()}
        </Typography>
        {activeTab === 'focus' && (
          <IconButton
            size="small"
            onClick={() => setFocusMaximized((prev) => !prev)}
            sx={{ position: variant === 'temporary' ? 'static' : 'absolute', right: 8 }}
            title={focusMaximized ? '退出聚焦最大化' : '聚焦最大化'}
          >
            {focusMaximized ? <ExpandMore /> : <ExpandLess />}
          </IconButton>
        )}
        {variant === 'temporary' && (
          <IconButton onClick={onClose} size="small">
            <Close />
          </IconButton>
        )}
      </Box>
      <Collapse in={!hideTabStrip} timeout={160} unmountOnExit>
        <Tabs
          ref={tabsRef}
          value={activeTab}
          onChange={(_, value) => onTabChange(value)}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          sx={{
            borderBottom: 1,
            borderColor: 'divider',
            '& .MuiTabs-indicator': {
              backgroundColor: '#6750A4',
            },
            '& .MuiTabs-scrollButtons': {
              width: 32,
              '&.Mui-disabled': {
                opacity: 0.3,
              },
            },
          }}
        >
          <Tab
            value="user"
            icon={<Person sx={{ fontSize: 20 }} />}
            sx={{
              minHeight: 48,
              color: 'text.secondary',
              '&.Mui-selected': {
                color: '#6750A4',
              },
            }}
          />
          <Tab
            value="focus"
            id="right-sidebar-tab-focus"
            icon={<CenterFocusStrong sx={{ fontSize: 20 }} />}
            sx={{
              minHeight: 48,
              color: 'text.secondary',
              '&.Mui-selected': {
                color: '#6750A4',
              },
            }}
          />
          <Tab
            value="context"
            icon={<AccountTree sx={{ fontSize: 20 }} />}
            sx={{
              minHeight: 48,
              color: 'text.secondary',
              '&.Mui-selected': {
                color: '#6750A4',
              },
            }}
          />
          <Tab
            value="objects"
            icon={<DeviceHub sx={{ fontSize: 20 }} />}
            sx={{
              minHeight: 48,
              color: 'text.secondary',
              '&.Mui-selected': {
                color: '#6750A4',
              },
            }}
          />
          <Tab
            value="graph"
            icon={<Hub sx={{ fontSize: 20 }} />}
            sx={{
              minHeight: 48,
              color: 'text.secondary',
              '&.Mui-selected': {
                color: '#6750A4',
              },
            }}
          />
          {memoryEngineConfigEnabled && (
            <Tab
              value="config"
              icon={<SettingsSuggest sx={{ fontSize: 20 }} />}
              sx={{
                minHeight: 48,
                color: 'text.secondary',
                '&.Mui-selected': {
                  color: '#6750A4',
                },
              }}
            />
          )}
        </Tabs>
      </Collapse>

      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          p: (activeTab === 'focus' && focusMaximized) || activeTab === 'graph' ? 0 : 2,
          overflow: activeTab === 'focus' || activeTab === 'graph' ? 'hidden' : 'auto',
          display: activeTab === 'focus' || activeTab === 'graph' ? 'flex' : 'block',
          flexDirection: activeTab === 'focus' || activeTab === 'graph' ? 'column' : undefined,
        }}
      >
        {renderPanel()}
      </Box>
    </Box>
  )



  return (
    <Drawer
      variant={variant || 'persistent'}
      anchor="right"
      open={open}
      onClose={onClose}
      transitionDuration={{ enter: 160, exit: 120 }}
      ModalProps={{
        keepMounted: variant !== 'temporary',
      }}
      sx={{
        width: variant === 'persistent' && open ? drawerWidth : 0,
        flexShrink: 0,
        '& .MuiDrawer-paper': {
          width: drawerWidth,
          boxSizing: 'border-box',
          borderLeft: '1px solid',
          borderColor: 'divider',
        },
      }}
    >
      {drawerContent}
    </Drawer>
  )
}

function SessionMemoryEnginePanel({ sessionId, contextPath }: { sessionId?: string; contextPath?: string }) {
  const guideDownloadHref = '/docs/session-memory-plugin-implementation-guide.md'
  const sampleProjectDownloadHref = '/guide-assets/session-memory-plugin-sample.zip'
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [endpoint, setEndpoint] = useState('')
  const [lastTestStatus, setLastTestStatus] = useState<'unknown' | 'success' | 'error'>('unknown')
  const [lastTestMessage, setLastTestMessage] = useState<string | null>(null)
  const [lastTestedAt, setLastTestedAt] = useState<string | null>(null)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [successText, setSuccessText] = useState<string | null>(null)
  const [recentCallsLoading, setRecentCallsLoading] = useState(false)
  const [recentCalls, setRecentCalls] = useState<SessionMemoryEngineCallLog[]>([])
  const [recentCallsErrorText, setRecentCallsErrorText] = useState<string | null>(null)
  const [primaryRequestPreviewDialogOpen, setPrimaryRequestPreviewDialogOpen] = useState(false)
  const [primaryRequestPreviewLoading, setPrimaryRequestPreviewLoading] = useState(false)
  const [primaryRequestPreviewErrorText, setPrimaryRequestPreviewErrorText] = useState<string | null>(null)
  const [primaryRequestPreview, setPrimaryRequestPreview] = useState<PrimaryModelLastRequestPreview | null>(null)
  const [primaryRequestPreviewLoadedContextPath, setPrimaryRequestPreviewLoadedContextPath] = useState<string | null>(null)

  const normalizedContextPath = contextPath && contextPath.trim() ? contextPath.trim() : '/'

  const loadRecentCalls = async (targetSessionId: string) => {
    setRecentCallsLoading(true)
    setRecentCallsErrorText(null)
    try {
      const result = await getSessionMemoryEngineRecentCalls(targetSessionId, 10)
      setRecentCalls(result.items || [])
    } catch (error: any) {
      setRecentCalls([])
      setRecentCallsErrorText(error?.message || '加载最近调用日志失败')
    } finally {
      setRecentCallsLoading(false)
    }
  }

  const loadPrimaryRequestPreview = async (targetSessionId: string, targetContextPath: string) => {
    setPrimaryRequestPreviewLoading(true)
    setPrimaryRequestPreviewErrorText(null)
    try {
      const result = await getPrimaryModelLastRequestPreview(targetSessionId, targetContextPath)
      setPrimaryRequestPreview(result.found ? (result.item ?? null) : null)
      setPrimaryRequestPreviewLoadedContextPath(targetContextPath)
    } catch (error: any) {
      setPrimaryRequestPreview(null)
      setPrimaryRequestPreviewLoadedContextPath(targetContextPath)
      setPrimaryRequestPreviewErrorText(error?.message || '加载 primary 请求预览失败')
    } finally {
      setPrimaryRequestPreviewLoading(false)
    }
  }

  const handleOpenPrimaryRequestPreviewDialog = () => {
    if (!sessionId) {
      return
    }

    setPrimaryRequestPreviewDialogOpen(true)

    if (primaryRequestPreviewLoading) {
      return
    }

    // Always refresh when opening the dialog so users see the latest request.
    void loadPrimaryRequestPreview(sessionId, normalizedContextPath)
  }

  const handleDownloadPrimaryRequestPreview = () => {
    if (!primaryRequestPreview) {
      return
    }

    const payload = {
      occurredAt: primaryRequestPreview.occurredAt,
      sessionId: primaryRequestPreview.sessionId,
      contextPath: primaryRequestPreview.contextPath,
      seq: primaryRequestPreview.seq,
      turnIndex: primaryRequestPreview.turnIndex,
      request: primaryRequestPreview.request,
    }

    const contextSuffix = primaryRequestPreview.contextPath
      .replace(/^\//, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_') || 'root'
    const timestamp = new Date(primaryRequestPreview.occurredAt).toISOString().replace(/[:.]/g, '-')
    const fileName = `primary-request-${contextSuffix}-${timestamp}.json`

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objectUrl
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(objectUrl)
  }

  useEffect(() => {
    if (!sessionId) {
      setEnabled(false)
      setEndpoint('')
      setLastTestStatus('unknown')
      setLastTestMessage(null)
      setLastTestedAt(null)
      setRecentCalls([])
      setRecentCallsErrorText(null)
      setPrimaryRequestPreviewDialogOpen(false)
      setPrimaryRequestPreview(null)
      setPrimaryRequestPreviewErrorText(null)
      setPrimaryRequestPreviewLoadedContextPath(null)
      setErrorText(null)
      setSuccessText(null)
      return
    }

    let active = true
    setLoading(true)
    setErrorText(null)
    setSuccessText(null)

    getSessionMemoryEngineConfig(sessionId)
      .then((config) => {
        if (!active) return
        setEnabled(Boolean(config.enabled))
        setEndpoint(config.endpoint || '')
        setLastTestStatus(config.lastTestStatus)
        setLastTestMessage(config.lastTestMessage)
        setLastTestedAt(config.lastTestedAt)
        void loadRecentCalls(sessionId)
      })
      .catch((error: any) => {
        if (!active) return
        setErrorText(error?.message || '加载会话配置失败')
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })

    return () => {
      active = false
    }
  }, [sessionId])

  useEffect(() => {
    if (!sessionId || !primaryRequestPreviewDialogOpen || primaryRequestPreviewLoading) {
      return
    }
    if (primaryRequestPreviewLoadedContextPath !== normalizedContextPath) {
      void loadPrimaryRequestPreview(sessionId, normalizedContextPath)
    }
  }, [
    sessionId,
    normalizedContextPath,
    primaryRequestPreviewDialogOpen,
    primaryRequestPreviewLoading,
    primaryRequestPreviewLoadedContextPath,
  ])

  const primaryRequestPreviewText = primaryRequestPreview
    ? [
        `contextPath: ${primaryRequestPreview.contextPath}`,
        `时间: ${new Date(primaryRequestPreview.occurredAt).toLocaleString()} | seq: ${primaryRequestPreview.seq} | turn: ${primaryRequestPreview.turnIndex}`,
        '',
        JSON.stringify(primaryRequestPreview.request, null, 2),
      ].join('\n')
    : ''

  const handleTest = async () => {
    if (!sessionId) {
      return
    }

    const normalizedEndpoint = endpoint.trim()
    if (!normalizedEndpoint) {
      setErrorText('请先填写 endpoint 再测试')
      setSuccessText(null)
      return
    }

    setTesting(true)
    setErrorText(null)
    setSuccessText(null)
    try {
      const result = await testSessionMemoryEngine(sessionId, { endpoint: normalizedEndpoint })
      setLastTestStatus(result.ok ? 'success' : 'error')
      setLastTestMessage(result.summary)
      setLastTestedAt(new Date().toISOString())
      setSuccessText(`测试完成（${result.latencyMs}ms）`)
      await loadRecentCalls(sessionId)
    } catch (error: any) {
      setLastTestStatus('error')
      setErrorText(error?.message || '测试失败')
      setSuccessText(null)
      await loadRecentCalls(sessionId)
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async () => {
    if (!sessionId) {
      return
    }

    setSaving(true)
    setErrorText(null)
    setSuccessText(null)
    try {
      const next = await updateSessionMemoryEngineConfig(sessionId, {
        enabled,
        endpoint: endpoint.trim(),
      })
      setEnabled(Boolean(next.enabled))
      setEndpoint(next.endpoint || '')
      setLastTestStatus(next.lastTestStatus)
      setLastTestMessage(next.lastTestMessage)
      setLastTestedAt(next.lastTestedAt)
      setSuccessText('配置已保存')
      await loadRecentCalls(sessionId)
    } catch (error: any) {
      setErrorText(error?.message || '保存失败')
      setSuccessText(null)
    } finally {
      setSaving(false)
    }
  }

  const saveDisabled = !sessionId || loading || saving || testing
  const testDisabled = !sessionId || loading || saving || testing

  const testStatusText =
    lastTestStatus === 'success'
      ? '最近测试：成功'
      : lastTestStatus === 'error'
        ? '最近测试：失败'
        : '最近测试：未执行'

  if (!sessionId) {
    return (
      <Typography variant="body2" color="text.secondary">
        请选择一个会话后配置自定义记忆引擎。
      </Typography>
    )
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      {loading && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <CircularProgress size={16} />
          <Typography variant="body2" color="text.secondary">正在加载会话配置...</Typography>
        </Box>
      )}

      {errorText && <Alert severity="error">{errorText}</Alert>}
      {successText && <Alert severity="success">{successText}</Alert>}

      <Paper
        elevation={0}
        sx={{
          p: 2,
          borderRadius: 2,
          border: '1px solid',
          borderColor: 'divider',
          bgcolor: 'surface.main',
          display: 'flex',
          flexDirection: 'column',
          gap: 1.5,
        }}
      >
        <FormControlLabel
          control={(
            <Switch
              checked={enabled}
              onChange={(_, checked) => setEnabled(checked)}
              disabled={loading || saving || testing}
            />
          )}
          label="启用自定义记忆引擎"
        />

        <TextField
          label="Endpoint"
          size="small"
          value={endpoint}
          onChange={(event) => setEndpoint(event.target.value)}
          placeholder="https://memory.example.com/higo/session-engine"
          fullWidth
          disabled={loading || saving || testing}
        />

        <Typography variant="caption" color="text.secondary">
          {testStatusText}
          {lastTestedAt ? `，时间：${new Date(lastTestedAt).toLocaleString()}` : ''}
        </Typography>

        {lastTestMessage && (
          <Typography variant="caption" color="text.secondary">
            结果：{lastTestMessage}
          </Typography>
        )}

        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="outlined"
            onClick={handleTest}
            disabled={testDisabled}
            startIcon={testing ? <CircularProgress size={14} /> : undefined}
            sx={{ textTransform: 'none' }}
          >
            测试 endpoint
          </Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={saveDisabled}
            startIcon={saving ? <CircularProgress size={14} /> : undefined}
            sx={{ textTransform: 'none' }}
          >
            保存配置
          </Button>
        </Box>

        <Box sx={{ mt: 0.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <Typography variant="subtitle2" sx={{ color: '#21005D' }}>
            最近 10 条调用日志
          </Typography>
          <Button
            size="small"
            variant="text"
            onClick={() => {
              if (!sessionId) {
                return
              }
              void loadRecentCalls(sessionId)
            }}
            disabled={recentCallsLoading}
            sx={{ textTransform: 'none', minWidth: 'auto', px: 0 }}
          >
            刷新
          </Button>
        </Box>

        {recentCallsLoading && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <CircularProgress size={14} />
            <Typography variant="caption" color="text.secondary">
              正在加载调用日志...
            </Typography>
          </Box>
        )}

        {recentCallsErrorText && (
          <Alert severity="warning" sx={{ py: 0.5 }}>
            {recentCallsErrorText}
          </Alert>
        )}

        {!recentCallsLoading && !recentCallsErrorText && recentCalls.length === 0 && (
          <Typography variant="caption" color="text.secondary">
            暂无调用日志。
          </Typography>
        )}

        {!recentCallsLoading && recentCalls.length > 0 && (
          <Paper
            elevation={0}
            sx={{
              borderRadius: 1.5,
              border: '1px solid',
              borderColor: 'divider',
              maxHeight: 220,
              overflow: 'auto',
              p: 1,
              bgcolor: '#FCFCFF',
            }}
          >
            <List dense disablePadding>
              {recentCalls.map((item, index) => (
                <ListItem key={`${item.occurredAt}-${index}`} disablePadding sx={{ mb: index === recentCalls.length - 1 ? 0 : 1 }}>
                  <Box sx={{ width: '100%' }}>
                    <Typography
                      variant="caption"
                      sx={{
                        display: 'block',
                        color: item.outcome === 'error' ? '#7F1D1D' : item.outcome === 'skipped' ? '#9A3412' : '#14532D',
                        fontWeight: 600,
                      }}
                    >
                      [{item.operation}] [{item.outcome}] {item.message}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', wordBreak: 'break-all' }}>
                      时间：{new Date(item.occurredAt).toLocaleString()} | endpoint：{item.endpoint || '未记录'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', wordBreak: 'break-all' }}>
                      sessionId：{item.sessionId}
                      {item.contextPath ? ` | contextPath：${item.contextPath}` : ''}
                      {typeof item.seq === 'number' ? ` | seq：${item.seq}` : ''}
                      {typeof item.subSeq === 'number' ? ` | subSeq：${item.subSeq}` : ''}
                      {typeof item.statusCode === 'number' ? ` | status：${item.statusCode}` : ''}
                    </Typography>
                  </Box>
                </ListItem>
              ))}
            </List>
          </Paper>
        )}

        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="caption" color="text.secondary">
            参考资料：
          </Typography>
          <Button
            component="a"
            href={guideDownloadHref}
            download="session-memory-plugin-implementation-guide.md"
            target="_blank"
            rel="noopener noreferrer"
            variant="text"
            size="small"
            sx={{
              textTransform: 'none',
              minWidth: 'auto',
              px: 0,
              py: 0,
              fontSize: 12,
            }}
          >
            实现指导书
          </Button>
          <Button
            component="a"
            href={sampleProjectDownloadHref}
            download="session-memory-plugin-sample.zip"
            target="_blank"
            rel="noopener noreferrer"
            variant="text"
            size="small"
            sx={{
              textTransform: 'none',
              minWidth: 'auto',
              px: 0,
              py: 0,
              fontSize: 12,
            }}
          >
            样例插件项目
          </Button>
        </Box>
      </Paper>

      <Paper
        elevation={0}
        sx={{
          p: 2,
          borderRadius: 2,
          border: '1px solid',
          borderColor: 'divider',
          bgcolor: 'surface.main',
          display: 'flex',
          flexDirection: 'column',
          gap: 1,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start' }}>
          <Button
            size="small"
            variant="text"
            onClick={handleOpenPrimaryRequestPreviewDialog}
            sx={{ textTransform: 'none', minWidth: 'auto', px: 0 }}
          >
            预览最近请求
          </Button>
        </Box>

        <Typography variant="caption" color="text.secondary">
          contextPath：{normalizedContextPath}
        </Typography>
      </Paper>

      <FilePreviewDialog
        open={primaryRequestPreviewDialogOpen}
        mode="text"
        title="Primary 请求预览"
        loading={primaryRequestPreviewLoading}
        canDownload={Boolean(primaryRequestPreview)}
        textContent={primaryRequestPreviewErrorText
          ? `加载失败\n${primaryRequestPreviewErrorText}`
          : primaryRequestPreview
            ? primaryRequestPreviewText
            : '当前 context_path 暂无 primary 请求记录。'}
        actionLabel="下载"
        onRefresh={() => {
          if (!sessionId) {
            return
          }
          void loadPrimaryRequestPreview(sessionId, normalizedContextPath)
        }}
        onClose={() => setPrimaryRequestPreviewDialogOpen(false)}
        onDownload={handleDownloadPrimaryRequestPreview}
      />
    </Box>
  )
}

function ConnectedObjectsPanel() {
  const [items, setItems] = useState<ConnectedObject[]>([])
  const [loading, setLoading] = useState(true)
  const [currentConnectedObjectId, setCurrentConnectedObjectId] = useState<string | null>(
    () => (window as Window & { __higoCurrentConnectedObjectId?: string | null }).__higoCurrentConnectedObjectId ?? null,
  )

  useEffect(() => {
    let active = true

    const load = async () => {
      try {
        const result = await getConnectedObjects()
        if (active) {
          setItems(result.items || [])
        }
      } finally {
        if (active) {
          setLoading(false)
        }
      }
    }

    void load()
    const timer = window.setInterval(() => {
      void load()
    }, 15000)

    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    const handleCurrentConnectedObjectChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ connectedObjectId?: string | null }>).detail
      setCurrentConnectedObjectId(detail?.connectedObjectId ?? null)
    }

    window.addEventListener('session:currentConnectedObjectChanged', handleCurrentConnectedObjectChanged)
    return () => {
      window.removeEventListener('session:currentConnectedObjectChanged', handleCurrentConnectedObjectChanged)
    }
  }, [])

  if (loading) {
    return <Typography variant="body2" color="text.secondary">正在加载连接对象...</Typography>
  }

  if (items.length === 0) {
    return <Typography variant="body2" color="text.secondary">暂无连接对象。</Typography>
  }

  return (
    <List dense disablePadding>
      {items.map((item) => {
        const statusColor =
          item.state === 'online' ? '#2E7D32' : item.state === 'stale' ? '#B26A00' : '#B3261E'
        const statusText =
          item.state === 'online' ? '在线' : item.state === 'stale' ? '失联' : '待清理'

        return (
          <ListItem key={item.id} disablePadding sx={{ mb: 0.75 }}>
            <Paper
              elevation={0}
              sx={{
                width: '100%',
                p: 1.25,
                borderRadius: 2,
                border: '1px solid',
                borderColor: 'divider',
                bgcolor: 'surface.main',
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                <Typography variant="subtitle2" sx={{ color: '#21005D', minWidth: 0, flex: 1 }} noWrap>
                  {item.displayName || item.objectIdempotencyKey}
                </Typography>
                {currentConnectedObjectId === item.id && (
                  <Box
                    sx={{
                      px: 0.75,
                      py: 0.25,
                      borderRadius: 1,
                      border: '1px solid',
                      borderColor: '#1E88E5',
                      bgcolor: '#E3F2FD',
                      color: '#1565C0',
                      flexShrink: 0,
                    }}
                  >
                    <Typography variant="caption" sx={{ display: 'block', fontWeight: 600, lineHeight: 1.2 }}>
                      当前
                    </Typography>
                  </Box>
                )}
              </Box>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>
                {item.objectType}
              </Typography>
              <Typography variant="caption" sx={{ color: statusColor, display: 'block', mt: 0.5 }}>
                {statusText}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>
                {item.objectIdempotencyKey}
              </Typography>
            </Paper>
          </ListItem>
        )
      })}
    </List>
  )
}

function ContextPathPanel({
  state,
  onSelect,
}: {
  state: SessionContextPanelState
  onSelect: (contextPath: string) => void
}) {
  const sortedItems = useMemo(() => {
    const items = [...(state.items || [])]
    return items.sort((a, b) => a.contextPath.localeCompare(b.contextPath))
  }, [state.items])

  if (!state.sessionId) {
    return (
      <Typography variant="body2" color="text.secondary">
        请选择一个会话后查看上下文。
      </Typography>
    )
  }

  if (state.loading) {
    return (
      <Typography variant="body2" color="text.secondary">
        正在加载上下文...
      </Typography>
    )
  }

  if (sortedItems.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        当前会话暂无可用上下文。
      </Typography>
    )
  }

  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 1.5, color: '#21005D' }}>
        当前路径：{state.activeContextPath}
      </Typography>

      <Paper
        elevation={0}
        sx={{
          borderRadius: 2,
          bgcolor: 'surface.main',
          border: '1px solid',
          borderColor: 'divider',
          p: 0.75,
        }}
      >
        <List dense disablePadding>
          {sortedItems.map((item) => {
            const depth = item.contextPath === '/' ? 0 : item.contextPath.split('/').filter(Boolean).length
            const selected = item.contextPath === state.activeContextPath
            let statusText = '空闲'
            if (item.hasRunningHandler) {
              statusText = '运行中'
            } else if (item.latestStopReason === 'length') {
              statusText = '空闲 · 长度受限'
            } else if (item.latestStopReason === 'error') {
              statusText = '空闲 · 错误'
            }

            const statusColor = item.hasRunningHandler
              ? '#2E7D32'
              : item.latestStopReason === 'error'
                ? '#B3261E'
                : 'text.secondary'

            return (
              <ListItem key={item.contextPath} disablePadding sx={{ mb: 0.5 }}>
                <ListItemButton
                  selected={selected}
                  onClick={() => onSelect(item.contextPath)}
                  sx={{
                    borderRadius: 2,
                    py: 1,
                    pl: 1.5 + depth * 1.2,
                    '&.Mui-selected': {
                      backgroundColor: '#EADDFF',
                      '&:hover': {
                        backgroundColor: '#D0BCFF',
                      },
                    },
                    '&:hover': {
                      backgroundColor: 'rgba(103, 80, 164, 0.08)',
                    },
                  }}
                >
                  <ListItemText
                    primary={item.contextPath}
                    secondary={statusText}
                    primaryTypographyProps={{
                      fontSize: '0.875rem',
                      fontWeight: selected ? 500 : 400,
                      color: selected ? '#21005D' : 'text.primary',
                      noWrap: true,
                    }}
                    secondaryTypographyProps={{
                      fontSize: '0.75rem',
                      color: statusColor,
                    }}
                  />
                </ListItemButton>
              </ListItem>
            )
          })}
        </List>
      </Paper>
    </Box>
  )
}

function UserPanel() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [detailsExpanded, setDetailsExpanded] = useState(false)

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  // 获取用户名首字母作为头像显示
  const getAvatarLetter = () => {
    if (user?.username) {
      return user.username.charAt(0).toUpperCase()
    }
    return '用'
  }

  return (
    <Box>
      <Box sx={{ textAlign: 'center', mb: 3 }}>
        <Avatar
          sx={{
            width: 80,
            height: 80,
            mx: 'auto',
            mb: 2,
            bgcolor: '#6750A4',
            fontSize: '2rem',
          }}
        >
          {getAvatarLetter()}
        </Avatar>
        <Typography variant="h6" sx={{ color: '#21005D' }}>
          {user?.username || '用户名'}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {user?.email || 'user@example.com'}
        </Typography>
      </Box>

      <Paper elevation={0} sx={{ p: 2, borderRadius: 2, bgcolor: 'surface.main' }}>
        <Button
          fullWidth
          variant="text"
          color="inherit"
          onClick={() => setDetailsExpanded((prev) => !prev)}
          endIcon={detailsExpanded ? <ExpandLess /> : <ExpandMore />}
          sx={{
            mb: 0.5,
            justifyContent: 'space-between',
            textTransform: 'none',
            borderRadius: 2,
            px: 0.5,
            py: 0.5,
            '& .MuiButton-endIcon': {
              ml: 0,
            },
          }}
        >
          <Typography variant="subtitle2" sx={{ color: '#21005D' }}>
            账户信息
          </Typography>
        </Button>

        <Collapse in={detailsExpanded}>
          <List dense>
            <ListItem>
              <ListItemText
                primary="用户ID"
                secondary={user?.id || '未知'}
                primaryTypographyProps={{ fontSize: '0.75rem', color: 'text.secondary' }}
                secondaryTypographyProps={{ fontSize: '0.875rem', color: 'text.primary' }}
              />
            </ListItem>
            <ListItem>
              <ListItemText
                primary="邀请人"
                secondary={user?.inviterUsername || '无'}
                primaryTypographyProps={{ fontSize: '0.75rem', color: 'text.secondary' }}
                secondaryTypographyProps={{ fontSize: '0.875rem', color: 'text.primary' }}
              />
            </ListItem>
          </List>
        </Collapse>

        <Divider sx={{ my: 2 }} />

        <Button
          fullWidth
          variant="outlined"
          color="error"
          startIcon={<Logout />}
          onClick={handleLogout}
          sx={{
            borderRadius: 2,
            textTransform: 'none',
          }}
        >
          退出登录
        </Button>
      </Paper>
    </Box>
  )
}

export default memo(RightSidebar)
