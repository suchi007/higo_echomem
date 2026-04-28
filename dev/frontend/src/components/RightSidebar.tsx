import { memo, useState } from 'react'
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
  ListItemText,
  Paper,
  IconButton,
  Button,
  Divider,
} from '@mui/material'
import Person from '@mui/icons-material/Person'
import Folder from '@mui/icons-material/Folder'
import Terminal from '@mui/icons-material/Terminal'
import Language from '@mui/icons-material/Language'
import CenterFocusStrong from '@mui/icons-material/CenterFocusStrong'
import Close from '@mui/icons-material/Close'
import Logout from '@mui/icons-material/Logout'
import ExpandMore from '@mui/icons-material/ExpandMore'
import ExpandLess from '@mui/icons-material/ExpandLess'
import type { RightPanelTab } from '../types'
import type { MessageFocus } from '../types/message'
import { useAuth } from '../contexts/AuthContext'
import { useNavigate } from 'react-router-dom'
import { FocusPanel } from './FocusPanel'

const DRAWER_WIDTH = 320

interface RightSidebarProps {
  open: boolean
  width?: number | string
  activeTab: RightPanelTab
  focus?: MessageFocus
  onTabChange: (tab: RightPanelTab) => void
  onClose?: () => void
  variant?: 'persistent' | 'temporary'
}

function RightSidebar({
  open,
  width,
  activeTab,
  focus,
  onTabChange,
  onClose,
  variant,
}: RightSidebarProps) {
  const drawerWidth = width ?? DRAWER_WIDTH
  const [focusMaximized, setFocusMaximized] = useState(false)

  const renderPanel = () => {
    switch (activeTab) {
      case 'user':
        return <UserPanel />
      case 'files':
        return <FilesPanel />
      case 'terminal':
        return <TerminalPanel />
      case 'mapping':
        return <MappingPanel />
      case 'focus':
        return <FocusPanel focus={focus} compact={focusMaximized} />
      default:
        return null
    }
  }

  const getPanelTitle = () => {
    switch (activeTab) {
      case 'user':
        return '用户信息'
      case 'files':
        return '会话文件'
      case 'terminal':
        return '终端'
      case 'mapping':
        return '端口映射'
      case 'focus':
        return focusMaximized
          ? (focus?.title?.trim() || '聚焦')
          : '聚焦'
      default:
        return '工具面板'
    }
  }

  const drawerContent = (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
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
      {!(activeTab === 'focus' && focusMaximized) && (
        <Tabs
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
            // 隐藏滚动条但保留滚动功能
            '& .MuiTabs-scroller': {
              scrollbarWidth: 'none',
              '&::-webkit-scrollbar': {
                display: 'none',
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
            value="files"
            icon={<Folder sx={{ fontSize: 20 }} />}
            sx={{
              minHeight: 48,
              color: 'text.secondary',
              '&.Mui-selected': {
                color: '#6750A4',
              },
            }}
          />
          <Tab
            value="terminal"
            icon={<Terminal sx={{ fontSize: 20 }} />}
            sx={{
              minHeight: 48,
              color: 'text.secondary',
              '&.Mui-selected': {
                color: '#6750A4',
              },
            }}
          />
          <Tab
            value="mapping"
            icon={<Language sx={{ fontSize: 20 }} />}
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
            icon={<CenterFocusStrong sx={{ fontSize: 20 }} />}
            sx={{
              minHeight: 48,
              color: 'text.secondary',
              '&.Mui-selected': {
                color: '#6750A4',
              },
            }}
          />
        </Tabs>
      )}

      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          p: activeTab === 'focus' && focusMaximized ? 0 : 2,
          overflow: activeTab === 'focus' ? 'hidden' : 'auto',
          display: activeTab === 'focus' ? 'flex' : 'block',
          flexDirection: activeTab === 'focus' ? 'column' : undefined,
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
      ModalProps={{ keepMounted: variant !== 'temporary' }}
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

function FilesPanel() {
  const files = [
    { name: 'main.ts', size: '2.4 KB' },
    { name: 'config.json', size: '1.1 KB' },
    { name: 'README.md', size: '3.2 KB' },
  ]

  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 2, color: '#21005D' }}>
        会话文件
      </Typography>
      <Paper elevation={0} sx={{ borderRadius: 2, bgcolor: 'surface.main' }}>
        <List dense>
          {files.map((file, index) => (
            <ListItem
              key={index}
              sx={{
                borderBottom: index < files.length - 1 ? '1px solid' : 'none',
                borderColor: 'divider',
              }}
            >
              <ListItemText
                primary={file.name}
                secondary={file.size}
                primaryTypographyProps={{ fontSize: '0.875rem' }}
                secondaryTypographyProps={{ fontSize: '0.75rem' }}
              />
            </ListItem>
          ))}
        </List>
      </Paper>
    </Box>
  )
}

function TerminalPanel() {
  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 2, color: '#21005D' }}>
        终端
      </Typography>
      <Paper
        elevation={0}
        sx={{
          p: 2,
          borderRadius: 2,
          bgcolor: '#1e1e1e',
          fontFamily: 'monospace',
          fontSize: '0.875rem',
          color: '#d4d4d4',
          minHeight: 200,
        }}
      >
        <Typography component="pre" sx={{ fontFamily: 'inherit', margin: 0 }}>
          $ npm install{'\n'}
          <span style={{ color: '#7ee787' }}>✓</span> 依赖安装完成{'\n'}
          $ npm run dev{'\n'}
          <span style={{ color: '#79c0ff' }}>➜</span> 服务启动于 http://localhost:3000{'\n'}
          {'\n'}
          Ready for commands...{'\n'}
        </Typography>
      </Paper>
    </Box>
  )
}

function MappingPanel() {
  const mappings = [
    { port: 3000, url: 'http://localhost:3000' },
    { port: 8080, url: 'http://localhost:8080' },
  ]

  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 2, color: '#21005D' }}>
        端口映射
      </Typography>
      <Paper elevation={0} sx={{ borderRadius: 2, bgcolor: 'surface.main' }}>
        <List dense>
          {mappings.map((mapping, index) => (
            <ListItem
              key={index}
              sx={{
                borderBottom: index < mappings.length - 1 ? '1px solid' : 'none',
                borderColor: 'divider',
              }}
            >
              <ListItemText
                primary={`端口 ${mapping.port}`}
                secondary={mapping.url}
                primaryTypographyProps={{ fontSize: '0.875rem' }}
                secondaryTypographyProps={{ fontSize: '0.75rem' }}
              />
            </ListItem>
          ))}
        </List>
      </Paper>
    </Box>
  )
}

export default memo(RightSidebar)
