import React, { useState, useEffect, forwardRef, useImperativeHandle } from 'react'
import {
  Box,
  Drawer,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Typography,
  Button,
  Divider,
  IconButton,
  Badge,
  Chip,
  Tooltip,
  keyframes,
  CircularProgress,
} from '@mui/material'
import Add from '@mui/icons-material/Add'
import Storage from '@mui/icons-material/Storage'
import SettingsSuggest from '@mui/icons-material/SettingsSuggest'
import Campaign from '@mui/icons-material/Campaign'
import Close from '@mui/icons-material/Close'
import Star from '@mui/icons-material/Star'
import StarBorder from '@mui/icons-material/StarBorder'
import DeleteOutlined from '@mui/icons-material/DeleteOutlined'
import InfoOutlined from '@mui/icons-material/InfoOutlined'
import type { FeatureTab } from '../types'
import type { Session } from '../api'
import { getSessions, createSession, deleteSession, toggleFavorite, ApiError } from '../api'
import higoDarkIcon from '../assets/icons/higo_dark.ico'

const DRAWER_WIDTH = 280

export interface LeftSidebarRef {
  getActiveSessionTitle: () => string
}

interface LeftSidebarProps {
  open: boolean
  activeTab: FeatureTab | 'session'
  activeSessionId?: string
  onTabChange: (tab: FeatureTab) => void
  onSessionClick?: (sessionId?: string) => void
  onNewSession?: (session: Session) => void
  onClose?: () => void
  variant?: 'persistent' | 'temporary'
}

function LeftSidebarComponent({
  open,
  activeTab,
  activeSessionId,
  onTabChange,
  onSessionClick,
  onNewSession,
  onClose,
  variant,
}: LeftSidebarProps, ref: React.ForwardedRef<LeftSidebarRef>) {
  const [sessions, setSessions] = useState<Session[]>([])
  const [loading, setLoading] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [error, setError] = useState<{ message: string; detail?: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  // 定义闪烁动画
  const flashAnimation = keyframes`
    0%, 100% { opacity: 1; }
    50% { opacity: 0.3; }
  `



  // 加载会话列表
  const loadSessions = async () => {
    try {
      setLoading(true)
      setError(null)
      const response = await getSessions()
      setSessions(response.sessions)
    } catch (err) {
      console.error('加载会话列表失败:', err)
      if (err instanceof ApiError) {
        setError({ message: err.message })
      } else {
        setError({ message: '加载失败' })
      }
    } finally {
      setLoading(false)
    }
  }

  // 首次加载会话列表
  useEffect(() => {
    loadSessions()
  }, [])

  // 监听会话标题更新事件
  useEffect(() => {
    const handleTitleUpdate = (event: CustomEvent<{ sessionId: string; title: string }>) => {
      const { sessionId, title } = event.detail
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, title } : s))
      )
      // 如果更新的是当前选中的会话，通知 HomePage 更新标题
      if (sessionId === activeSessionId) {
        window.dispatchEvent(new CustomEvent('session:activeTitleChanged', {
          detail: { title }
        }))
      }
    }

    window.addEventListener('session:titleUpdated', handleTitleUpdate as EventListener)
    return () => {
      window.removeEventListener('session:titleUpdated', handleTitleUpdate as EventListener)
    }
  }, [activeSessionId])

  // 监听其它页面创建会话事件，确保侧栏列表实时同步
  useEffect(() => {
    const handleSessionCreated = (event: CustomEvent<{ session: Session }>) => {
      const created = event.detail?.session
      if (!created) return

      setSessions((prev) => {
        const exists = prev.some((s) => s.id === created.id)
        if (exists) return prev
        return [created, ...prev]
      })
    }

    window.addEventListener('session:created', handleSessionCreated as EventListener)
    return () => {
      window.removeEventListener('session:created', handleSessionCreated as EventListener)
    }
  }, [])

  // 暴露方法给父组件获取当前选中会话标题
  useImperativeHandle(ref, () => ({
    getActiveSessionTitle: () => {
      if (!activeSessionId) return '新会话'
      const session = sessions.find((s) => s.id === activeSessionId)
      return session?.title || '新会话'
    }
  }), [activeSessionId, sessions])

  // 创建新会话
  const handleNewSession = async () => {
    try {
      setLoading(true)
      setError(null)
      const newSession = await createSession({
        title: '新会话',
      })
      setSessions((prev) => [newSession, ...prev])
      onNewSession?.(newSession)
      if (variant === 'temporary') onClose?.()
    } catch (err) {
      console.error('创建会话失败:', err)
      if (err instanceof ApiError) {
        const isSessionLimitReached = /会话.*(上限|最大)|最多.*会话|maximum\s*sessions?/i.test(err.message)
        if (isSessionLimitReached) {
          setError({ message: '会话数量达到最大值' })
          return
        }
        // 使用简短提示 + 详细原因的方式
        setError({
          message: '创建会话失败',
          detail: err.message,
        })
      } else {
        setError({ message: '创建会话失败' })
      }
    } finally {
      setLoading(false)
    }
  }

  // 切换收藏状态
  const handleToggleFavorite = async (
    e: React.MouseEvent,
    sessionId: string,
    currentStatus: boolean
  ) => {
    e.stopPropagation()
    try {
      await toggleFavorite(sessionId, !currentStatus)
      // 更新本地状态
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId ? { ...s, isFavorite: !currentStatus } : s
        )
      )
    } catch (err) {
      console.error('切换收藏状态失败:', err)
    }
  }

  // 删除会话
  const handleDeleteSession = async (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation()
    e.preventDefault()
    
    // 如果正在删除中，忽略点击
    if (deletingId === sessionId) return
    
    // 使用最新的 confirmDelete 状态
    const isConfirming = confirmDelete === sessionId
    
    if (!isConfirming) {
      // 首次点击，显示确认提示
      setConfirmDelete(sessionId)
      // 3秒后自动取消确认状态
      setTimeout(() => {
        setConfirmDelete((prev) => {
          if (prev === sessionId) {
            return null
          }
          return prev
        })
      }, 3000)
      return
    }

    // 确认删除 - 立即从本地列表移除，避免用户重复点击
    setConfirmDelete(null)
    setDeletingId(sessionId)
    
    // 立即从列表中移除（乐观更新）
    setSessions((prev) => prev.filter((s) => s.id !== sessionId))
    
    // 如果删除的是当前选中的会话，通知父组件
    if (activeSessionId === sessionId) {
      onSessionClick?.('')
    }
    
    try {
      await deleteSession(sessionId)
    } catch (err) {
      console.error('删除会话失败:', err)
      // 删除失败，恢复列表（重新加载）
      setError({ message: '删除会话失败，请刷新重试' })
      loadSessions()
    } finally {
      setDeletingId(null)
    }
  }

  const menuItems = [
    { id: 'sandbox' as FeatureTab, label: 'SSH环境', icon: <Storage /> },
    { id: 'global-config' as FeatureTab, label: '全局配置', icon: <SettingsSuggest /> },
    { id: 'promotion' as FeatureTab, label: '分享与推广', icon: <Campaign /> },
  ]

  // 格式化时间
  const formatTime = (timestamp: string): string => {
    const date = new Date(timestamp)
    const now = new Date()
    const diff = now.getTime() - date.getTime()

    if (diff < 3600000) {
      return '刚刚'
    } else if (diff < 86400000) {
      return `${Math.floor(diff / 3600000)}小时前`
    } else {
      return `${Math.floor(diff / 86400000)}天前`
    }
  }

  const drawerContent = (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Logo标题栏 - 高度与内容栏标题对齐 */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: variant === 'temporary' ? 'space-between' : 'flex-start',
          gap: 1.5,
          px: 2,
          py: 1.5,
          borderBottom: '1px solid',
          borderColor: 'divider',
          backgroundColor: 'background.paper',
          height: '64px',
          boxSizing: 'border-box',
        }}
      >
        <Box
          sx={{
            width: 36,
            height: 36,
            borderRadius: '50%',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          <Box
            component="img"
            src={higoDarkIcon}
            alt="HIGO icon"
            sx={{
              width: '100%',
              height: '100%',
              display: 'block',
              objectFit: 'cover',
            }}
          />
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column' }}>
          <Typography
            variant="h6"
            sx={{
              fontWeight: 600,
              color: '#21005D',
              fontSize: '1.1rem',
              lineHeight: 1.2,
            }}
          >
            HIGO Office
          </Typography>
          <Typography
            variant="caption"
            sx={{
              color: 'text.secondary',
              fontSize: '0.75rem',
            }}
          >
            海狗们自己的智慧办公
          </Typography>
        </Box>
        {variant === 'temporary' && (
          <IconButton onClick={onClose} size="small" sx={{ ml: 'auto' }}>
            <Close />
          </IconButton>
        )}
      </Box>

      <Box sx={{ p: 2, pb: 1 }}>
        <Button
          fullWidth
          variant="contained"
          startIcon={<Add />}
          onClick={handleNewSession}
          disabled={loading}
          sx={{
            borderRadius: 20,
            py: 1,
            color: 'white',
            background: 'linear-gradient(135deg, #6750A4 0%, #21005D 100%)',
            '&:hover': {
              color: 'white',
              background: 'linear-gradient(135deg, #7B61B5 0%, #3A1860 100%)',
            },
            '&.Mui-disabled': {
              color: 'rgba(255, 255, 255, 0.7)',
              background: 'linear-gradient(135deg, #9B8FC0 0%, #5A4A80 100%)',
            },
          }}
        >
          新会话
        </Button>
      </Box>

      <List sx={{ px: 1 }}>
        {menuItems.map((item) => (
          <ListItem key={item.id} disablePadding sx={{ mb: 0.5 }}>
            <ListItemButton
              selected={activeTab === item.id}
              onClick={() => {
                onTabChange(item.id)
                if (variant === 'temporary') onClose?.()
              }}
              sx={{
                borderRadius: 2,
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
              <ListItemIcon
                sx={{
                  color: activeTab === item.id ? '#6750A4' : 'text.secondary',
                  minWidth: 40,
                }}
              >
                {item.icon}
              </ListItemIcon>
              <ListItemText
                primary={item.label}
                primaryTypographyProps={{
                  fontWeight: activeTab === item.id ? 500 : 400,
                  color: activeTab === item.id ? '#21005D' : 'text.primary',
                }}
              />
            </ListItemButton>
          </ListItem>
        ))}
      </List>

      <Divider sx={{ my: 1, mx: 2 }} />

      <Box sx={{ pl: 3, pr: 4, py: 1, display: 'flex', alignItems: 'center' }}>
        <Box sx={{ flex: 1 }}>
          <ListItemText
            primary="会话清单"
            primaryTypographyProps={{
              fontWeight: 500,
              color: '#21005D',
              fontSize: '0.875rem',
            }}
          />
        </Box>
        <Badge badgeContent={sessions.length} color="primary">
          <Box sx={{ width: 8 }} />
        </Badge>
      </Box>

      <List sx={{ px: 2 }}>
        {error && (
          <ListItem
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
              animation: `${flashAnimation} 1s ease-in-out 3`,
            }}
          >
            <Typography variant="caption" color="error" sx={{ fontWeight: 500 }}>
              {error.message}
            </Typography>
            {error.detail && (
              <Tooltip title={error.detail} placement="right" arrow>
                <InfoOutlined
                  sx={{
                    fontSize: 16,
                    color: 'error.main',
                    cursor: 'help',
                    opacity: 0.8,
                  }}
                />
              </Tooltip>
            )}
          </ListItem>
        )}
        {sessions.length === 0 && !error && !loading && (
          <ListItem>
            <Typography variant="caption" color="text.secondary">
              暂无会话，点击上方按钮创建
            </Typography>
          </ListItem>
        )}
        {sessions.map((session) => {
          const isSelected = activeSessionId === session.id
          return (
            <ListItem key={session.id} disablePadding sx={{ mb: 0.5 }}>
              <ListItemButton
                selected={isSelected}
                onClick={() => {
                  onSessionClick?.(session.id)
                  if (variant === 'temporary') onClose?.()
                }}
                sx={{
                  borderRadius: 2,
                  py: 1,
                  // 使用 !important 确保选中样式优先
                  '&.Mui-selected': {
                    backgroundColor: '#EADDFF !important',
                    '&:hover': {
                      backgroundColor: '#D0BCFF !important',
                    },
                  },
                  '&:hover': {
                    backgroundColor: 'rgba(103, 80, 164, 0.08)',
                  },
                }}
              >
                <ListItemText
                  primary={
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
                      <Box
                        component="span"
                        sx={{
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {session.title}
                      </Box>
                      {session.sessionType === 'embedded' ? (
                        <Chip
                          label="嵌入式"
                          size="small"
                          sx={{
                            height: 20,
                            borderRadius: 1,
                            fontSize: '0.68rem',
                            fontWeight: 600,
                            color: '#4D2F7A',
                            backgroundColor: 'rgba(103, 80, 164, 0.14)',
                            flexShrink: 0,
                          }}
                        />
                      ) : null}
                    </Box>
                  }
                  secondary={formatTime(session.updatedAt)}
                  primaryTypographyProps={{
                    fontSize: '0.875rem',
                    noWrap: false,
                  }}
                  secondaryTypographyProps={{
                    fontSize: '0.75rem',
                  }}
                  sx={{
                    flex: 1,
                    minWidth: 0, // 确保文本可以正确截断
                    mr: 1, // 与按钮之间留一点间距
                  }}
                />
                <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                  <IconButton
                    size="small"
                    onClick={(e) => handleToggleFavorite(e, session.id, session.isFavorite)}
                    sx={{
                      color: session.isFavorite ? '#6750A4' : 'text.disabled',
                      p: 0.5,
                    }}
                  >
                    {session.isFavorite ? (
                      <Star sx={{ fontSize: 18 }} />
                    ) : (
                      <StarBorder sx={{ fontSize: 18 }} />
                    )}
                  </IconButton>
                  <IconButton
                    size="small"
                    onClick={(e) => handleDeleteSession(e, session.id)}
                    disabled={deletingId === session.id}
                    sx={{
                      color: confirmDelete === session.id ? 'error.main' : 'text.disabled',
                      p: 0.5,
                      '&:hover': {
                        color: 'error.main',
                      },
                      '&.Mui-disabled': {
                        color: 'text.disabled',
                        opacity: 0.5,
                      },
                    }}
                    title={confirmDelete === session.id ? '再次点击确认删除' : '删除会话'}
                  >
                    {deletingId === session.id ? (
                      <CircularProgress size={16} sx={{ color: '#6750A4' }} />
                    ) : (
                      <DeleteOutlined sx={{ fontSize: 18 }} />
                    )}
                  </IconButton>
                </Box>
              </ListItemButton>
            </ListItem>
          )
        })}
      </List>
    </Box>
  )

  return (
    <Drawer
      variant={variant || 'persistent'}
      anchor="left"
      open={open}
      onClose={onClose}
      transitionDuration={{ enter: 160, exit: 120 }}
      ModalProps={{ keepMounted: variant !== 'temporary' }}
      sx={{
        width: variant === 'persistent' && open ? DRAWER_WIDTH : 0,
        flexShrink: 0,
        '& .MuiDrawer-paper': {
          width: DRAWER_WIDTH,
          boxSizing: 'border-box',
          borderRight: '1px solid',
          borderColor: 'divider',
        },
      }}
    >
      {drawerContent}
    </Drawer>
  )
}

const LeftSidebar = React.memo(forwardRef(LeftSidebarComponent))

export default LeftSidebar
