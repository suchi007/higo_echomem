import { useEffect, useState } from 'react'
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  Tooltip,
  Typography,
} from '@mui/material'
import CodeIcon from '@mui/icons-material/Code'
import DescriptionIcon from '@mui/icons-material/Description'
import Fullscreen from '@mui/icons-material/Fullscreen'
import FullscreenExit from '@mui/icons-material/FullscreenExit'
import LanguageIcon from '@mui/icons-material/Language'
import Refresh from '@mui/icons-material/Refresh'
import type { PreviewEngine, PreviewMode } from '../../features/link-handler/types'
import { LinkPreviewBody, getDefaultPreviewEngine } from './LinkPreviewBody'

interface FilePreviewDialogProps {
  open: boolean
  mode: PreviewMode
  title: string
  loading?: boolean
  downloadLoading?: boolean
  canDownload?: boolean
  textContent?: string
  objectUrl?: string
  iframeUrl?: string
  engines?: PreviewEngine[]
  activeEngine?: PreviewEngine
  reason?: string
  actionLabel?: string
  onRefresh?: () => void
  onSwitchEngine?: (engine: PreviewEngine) => void
  onFocusResource?: () => void
  onClose: () => void
  onDownload: () => void
}

export function FilePreviewDialog({
  open,
  mode,
  title,
  loading = false,
  downloadLoading = false,
  canDownload = true,
  textContent,
  objectUrl,
  iframeUrl,
  engines = [],
  activeEngine,
  reason,
  actionLabel = '下载',
  onRefresh,
  onSwitchEngine,
  onFocusResource,
  onClose,
  onDownload,
}: FilePreviewDialogProps) {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    if (!open) {
      setMaximized(false)
    }
  }, [open])

  const dialogHeight = maximized ? '100vh' : 'min(82vh, 920px)'
  const contentPadding = 3
  const resolvedEngine: PreviewEngine = activeEngine || getDefaultPreviewEngine(mode)

  const getEngineLabel = (engine: PreviewEngine): string => {
    if (engine === 'html-iframe') return '网页预览'
    if (engine === 'web-iframe') return '网页预览'
    if (engine === 'markdown-render') return 'Markdown 渲染'
    if (engine === 'source') return '源码预览'
    if (engine === 'image') return '图片预览'
    if (engine === 'pdf') return 'PDF 预览'
    return engine
  }

  const getEngineIcon = (engine: PreviewEngine) => {
    if (engine === 'html-iframe') return <LanguageIcon fontSize="small" />
    if (engine === 'web-iframe') return <LanguageIcon fontSize="small" />
    if (engine === 'markdown-render') return <DescriptionIcon fontSize="small" />
    if (engine === 'source') return <CodeIcon fontSize="small" />
    if (engine === 'image') return <DescriptionIcon fontSize="small" />
    if (engine === 'pdf') return <DescriptionIcon fontSize="small" />
    return <DescriptionIcon fontSize="small" />
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth={maximized ? false : 'md'}
      fullWidth
      fullScreen={maximized}
      PaperProps={{
        sx: {
          m: maximized ? 0 : undefined,
          width: '100%',
          height: dialogHeight,
          maxWidth: maximized ? '100%' : undefined,
          maxHeight: maximized ? '100%' : undefined,
          borderRadius: maximized ? 0 : undefined,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        },
      }}
    >
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
          pr: 1,
        }}
      >
        <Typography
          variant="h6"
          component="span"
          sx={{
            fontWeight: 600,
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={title}
        >
          {title}
        </Typography>
        {engines.length > 1 && (
          <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            {engines.map((engine) => (
              <Tooltip title={getEngineLabel(engine)} key={engine}>
                <IconButton
                  size="small"
                  color={resolvedEngine === engine ? 'primary' : 'default'}
                  onClick={() => onSwitchEngine?.(engine)}
                >
                  {getEngineIcon(engine)}
                </IconButton>
              </Tooltip>
            ))}
          </Box>
        )}
        {onFocusResource && (
          <Tooltip title="聚焦">
            <IconButton size="small" onClick={onFocusResource}>
              <Box
                sx={{
                  position: 'relative',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  lineHeight: 0,
                }}
              >
                <Fullscreen fontSize="small" />
                <Box
                  component="span"
                  sx={{
                    position: 'absolute',
                    width: 4,
                    height: 4,
                    borderRadius: '50%',
                    bgcolor: 'currentColor',
                  }}
                />
              </Box>
            </IconButton>
          </Tooltip>
        )}
        {onRefresh && (
          <Tooltip title="刷新">
            <IconButton size="small" onClick={onRefresh} disabled={loading || downloadLoading}>
              <Refresh fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
        <Tooltip title={maximized ? '还原' : '最大化'}>
          <IconButton size="small" onClick={() => setMaximized((prev) => !prev)}>
            {maximized ? <FullscreenExit fontSize="small" /> : <Fullscreen fontSize="small" />}
          </IconButton>
        </Tooltip>
      </DialogTitle>
      {loading && <LinearProgress />}
      <DialogContent
        dividers
        sx={{
          p: contentPadding,
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <LinkPreviewBody
          mode={mode}
          loading={loading}
          textContent={textContent}
          objectUrl={objectUrl}
          iframeUrl={iframeUrl}
          activeEngine={resolvedEngine}
          reason={reason}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={downloadLoading}>关闭</Button>
        <Button variant="contained" onClick={onDownload} disabled={loading || downloadLoading || !canDownload}>
          {downloadLoading ? <CircularProgress size={18} color="inherit" /> : actionLabel}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
