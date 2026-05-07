import { memo } from 'react'
import { Box, IconButton, Typography } from '@mui/material'
import MenuOpen from '@mui/icons-material/MenuOpen'
import ChevronRight from '@mui/icons-material/ChevronRight'
import ChevronLeft from '@mui/icons-material/ChevronLeft'
import ArrowBack from '@mui/icons-material/ArrowBack'

type RightSidebarMode = 'closed' | 'level1' | 'level2'

interface TitleBarProps {
  title: string
  contextPath?: string
  onResetContextPath?: () => void
  hideLeftToggle?: boolean
  leftSidebarOpen: boolean
  leftSidebarFloating: boolean
  rightSidebarMode: RightSidebarMode
  canSecondExpand: boolean
  onToggleLeftSidebar: () => void
  onToggleRightSidebar: () => void
  onExpandRightSidebar: () => void
  onCollapseRightSidebar: () => void
}

function TitleBar({
  title,
  contextPath,
  onResetContextPath,
  hideLeftToggle = false,
  leftSidebarOpen,
  leftSidebarFloating,
  rightSidebarMode,
  canSecondExpand,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  onExpandRightSidebar,
  onCollapseRightSidebar,
}: TitleBarProps) {
  const showContextPath = Boolean(contextPath && contextPath !== '/')

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        px: 2,
        py: 1.5,
        borderBottom: '1px solid',
        borderColor: 'divider',
        backgroundColor: 'background.paper',
        height: '64px',
        boxSizing: 'border-box',
      }}
    >
      {hideLeftToggle ? (
        <Box sx={{ width: 40, height: 40, flexShrink: 0 }} />
      ) : (
        <IconButton
          onClick={onToggleLeftSidebar}
          sx={{
            color: 'text.secondary',
            transform: leftSidebarOpen ? 'none' : 'rotate(180deg)',
            transition: 'transform 0.2s',
          }}
          title={leftSidebarFloating ? '左栏当前为悬浮模式，可临时展开' : '展开/收起左侧栏'}
        >
          <MenuOpen />
        </IconButton>
      )}

      <Box sx={{ flex: 1, minWidth: 0, px: 2, textAlign: 'center' }}>
        <Typography
          variant="h6"
          sx={{
            fontWeight: 500,
            color: '#21005D',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={title}
        >
          {title}
        </Typography>
        {showContextPath && (
          <Box
            sx={{
              mt: 0.25,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 0.75,
              minWidth: 0,
            }}
          >
            <Typography
              variant="caption"
              sx={{
                color: 'text.secondary',
                maxWidth: 320,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={contextPath}
            >
              {contextPath}
            </Typography>
            <IconButton
              size="small"
              onClick={onResetContextPath}
              title="回到根路径"
              sx={{
                width: 22,
                height: 22,
                color: 'text.secondary',
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: 1,
                '&:hover': {
                  color: '#21005D',
                  borderColor: '#6750A4',
                  backgroundColor: 'rgba(103, 80, 164, 0.08)',
                },
              }}
            >
              <ArrowBack sx={{ fontSize: 14 }} />
            </IconButton>
          </Box>
        )}
      </Box>

      {canSecondExpand ? (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 0.5,
            minWidth: 88,
          }}
        >
          {rightSidebarMode !== 'level2' && (
            <IconButton
              onClick={onExpandRightSidebar}
              sx={{ color: 'text.secondary' }}
              title="展开右侧栏"
            >
              <ChevronLeft />
            </IconButton>
          )}
          {rightSidebarMode !== 'closed' && (
            <IconButton
              onClick={onCollapseRightSidebar}
              sx={{ color: 'text.secondary' }}
              title="收起右侧栏"
            >
              <ChevronRight />
            </IconButton>
          )}
        </Box>
      ) : (
        <IconButton
          onClick={onToggleRightSidebar}
          sx={{
            color: 'text.secondary',
            transform: rightSidebarMode !== 'closed' ? 'none' : 'rotate(180deg)',
            transition: 'transform 0.2s',
          }}
        >
          <ChevronRight />
        </IconButton>
      )}
    </Box>
  )
}

export default memo(TitleBar)
