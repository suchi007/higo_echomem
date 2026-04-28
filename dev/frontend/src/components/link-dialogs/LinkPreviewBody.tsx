import { lazy, Suspense, useMemo } from 'react'
import { Box, Typography } from '@mui/material'
import { escapeRawHtmlTags } from '../common/markdownUtils'
import type { PreviewEngine, PreviewMode } from '../../features/link-handler/types'

const MarkdownRenderer = lazy(async () => {
  const mod = await import('../common/MarkdownRenderer')
  return { default: mod.MarkdownRenderer }
})

interface LinkPreviewBodyProps {
  mode: PreviewMode
  loading?: boolean
  textContent?: string
  objectUrl?: string
  iframeUrl?: string
  activeEngine?: PreviewEngine
  reason?: string
  disableInternalFrame?: boolean
}

export function getDefaultPreviewEngine(mode: PreviewMode): PreviewEngine {
  if (mode === 'html') return 'html-iframe'
  if (mode === 'web') return 'web-iframe'
  if (mode === 'markdown') return 'markdown-render'
  if (mode === 'text') return 'source'
  if (mode === 'image') return 'image'
  if (mode === 'pdf') return 'pdf'
  return 'source'
}

export function LinkPreviewBody({
  mode,
  loading = false,
  textContent,
  objectUrl,
  iframeUrl,
  activeEngine,
  reason,
  disableInternalFrame = false,
}: LinkPreviewBodyProps) {
  const markdownContent = useMemo(() => escapeRawHtmlTags(textContent || ''), [textContent])
  const showLoadingPlaceholder = loading && !textContent && !objectUrl && !iframeUrl && !reason
  const resolvedEngine = activeEngine || getDefaultPreviewEngine(mode)

  const sourcePreview = (
    <Box
      component="pre"
      sx={{
        m: 0,
        p: 1,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        fontSize: '0.85rem',
        flex: 1,
        minHeight: 0,
        overflow: 'auto',
        backgroundColor: disableInternalFrame ? 'transparent' : '#F8F8F8',
        borderRadius: disableInternalFrame ? 0 : 1,
        display: showLoadingPlaceholder ? 'none' : 'block',
      }}
    >
      {textContent || ''}
    </Box>
  )

  return (
    <>
      {showLoadingPlaceholder && (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Typography color="text.secondary">正在加载文件预览...</Typography>
        </Box>
      )}

      {mode === 'text' && sourcePreview}

      {mode === 'markdown' && resolvedEngine === 'source' && sourcePreview}

      {mode === 'markdown' && resolvedEngine === 'markdown-render' && (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            borderRadius: disableInternalFrame ? 0 : 1,
            bgcolor: disableInternalFrame ? 'transparent' : '#fff',
            border: disableInternalFrame ? 'none' : '1px solid',
            borderColor: disableInternalFrame ? 'transparent' : 'divider',
            p: 2,
          }}
        >
          <Suspense fallback={sourcePreview}>
            <MarkdownRenderer
              content={markdownContent}
              isStreaming={false}
              sx={{
                '& [data-streamdown="root"]': {
                  fontSize: '0.95rem',
                  lineHeight: 1.7,
                },
              }}
            />
          </Suspense>
        </Box>
      )}

      {mode === 'html' && resolvedEngine === 'source' && sourcePreview}

      {mode === 'html' && resolvedEngine === 'html-iframe' && objectUrl && (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            borderRadius: disableInternalFrame ? 0 : 1,
            bgcolor: disableInternalFrame ? 'transparent' : '#fff',
            border: disableInternalFrame ? 'none' : '1px solid',
            borderColor: disableInternalFrame ? 'transparent' : 'divider',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'flex-start',
          }}
        >
          <Box
            component="iframe"
            title="sandboxed html preview"
            sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
            referrerPolicy="no-referrer"
            src={objectUrl}
            sx={{
              width: '100%',
              minWidth: '100%',
              height: '100%',
              minHeight: '100%',
              border: 'none',
              bgcolor: '#fff',
              display: 'block',
              flexShrink: 0,
            }}
          />
        </Box>
      )}

      {mode === 'web' && resolvedEngine === 'web-iframe' && iframeUrl && (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
            borderRadius: disableInternalFrame ? 0 : 1,
            bgcolor: disableInternalFrame ? 'transparent' : '#fff',
            border: disableInternalFrame ? 'none' : '1px solid',
            borderColor: disableInternalFrame ? 'transparent' : 'divider',
          }}
        >
          <Box
            component="iframe"
            title="web preview"
            src={iframeUrl}
            sx={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
          />
        </Box>
      )}

      {mode === 'image' && objectUrl && (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            overflow: 'auto',
          }}
        >
          <Box component="img" src={objectUrl} alt="preview" sx={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        </Box>
      )}

      {mode === 'pdf' && objectUrl && (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
            borderRadius: 1,
          }}
        >
          <Box
            component="iframe"
            src={objectUrl}
            title="pdf preview"
            sx={{ width: '100%', height: '100%', border: 'none' }}
          />
        </Box>
      )}

      {mode === 'download-only' && (
        <Typography color="text.secondary">{reason || '该文件不支持预览，请使用下载。'}</Typography>
      )}
    </>
  )
}
