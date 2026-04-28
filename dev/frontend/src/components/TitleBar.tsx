import { memo } from 'react'
import { Box, IconButton, Typography } from '@mui/material'
import MenuOpen from '@mui/icons-material/MenuOpen'
import ChevronRight from '@mui/icons-material/ChevronRight'
import ChevronLeft from '@mui/icons-material/ChevronLeft'

type RightSidebarMode = 'closed' | 'level1' | 'level2'

interface TitleBarProps {
  title: string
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
  leftSidebarOpen,
  leftSidebarFloating,
  rightSidebarMode,
  canSecondExpand,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  onExpandRightSidebar,
  onCollapseRightSidebar,
}: TitleBarProps) {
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

      <Typography variant="h6" sx={{ fontWeight: 500, color: '#21005D' }}>
        {title}
      </Typography>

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
