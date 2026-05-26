import { useEffect, useRef, useState } from 'react'
import {
  Box,
  Button,
  Chip,
  Collapse,
  IconButton,
  LinearProgress,
  Stack,
  Typography,
} from '@mui/material'
import OpenInNew from '@mui/icons-material/OpenInNew'
import DownloadOutlined from '@mui/icons-material/DownloadOutlined'
import Refresh from '@mui/icons-material/Refresh'
import ExpandMore from '@mui/icons-material/ExpandMore'
import ExpandLess from '@mui/icons-material/ExpandLess'
import CenterFocusWeak from '@mui/icons-material/CenterFocusWeak'
import type { PreviewMode } from '../features/link-handler/types'
import type { MessageFocus } from '../types/message'
import { LinkPreviewBody } from './link-dialogs/LinkPreviewBody'
import {
  buildSSHFileDownloadUrl,
  downloadSSHFileBlob,
  extractSSHFileMeta,
  fetchSSHFilePreviewProbe,
} from '../api/services/sshFileService'
import { parseSSHFileTarget } from '../features/link-handler/sshPathParser'
import { decidePreview } from '../features/link-handler/previewStrategies'

interface FocusPreviewState {
  mode: PreviewMode
  title: string
  reason?: string
  textContent?: string
  objectUrl?: string
  iframeUrl?: string
  actionUrl?: string
  actionType?: 'open' | 'download'
}

const EMPTY_PREVIEW: FocusPreviewState = {
  mode: 'download-only',
  title: '',
}

function isHtmlLikeFile(path: string, fileName?: string): boolean {
  const source = (fileName || path || '').toLowerCase()
  return source.endsWith('.html') || source.endsWith('.htm') || source.endsWith('.xhtml')
}

function isMarkdownLikeFile(path: string, fileName?: string): boolean {
  const source = (fileName || path || '').toLowerCase()
  return source.endsWith('.md') || source.endsWith('.markdown') || source.endsWith('.mdown')
}

function getFileName(path: string, fallback?: string): string {
  if (fallback) return fallback
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] || 'download'
}

function createHtmlPreviewObjectUrl(blob: Blob): string {
  const htmlBlob = new Blob([blob], { type: 'text/html;charset=utf-8' })
  return URL.createObjectURL(htmlBlob)
}

function getMappedLinkTitle(uri: string): string {
  try {
    const url = new URL(uri)
    const path = `${url.pathname}${url.search}${url.hash}`
    return path && path !== '/' ? `${url.hostname}${path}` : url.hostname
  } catch {
    return uri
  }
}

function getFocusTypeLabel(type: MessageFocus['type']): string {
  if (type === 'ssh_file') return '文件'
  if (type === 'mapped_app') return '映射应用'
  return '链接'
}

function triggerDownload(url: string) {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.rel = 'noopener noreferrer'
  anchor.target = '_self'
  anchor.download = ''
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
}

export function FocusPanel({
  focus,
  compact = false,
}: {
  focus?: MessageFocus
  compact?: boolean
}) {
  const previewUrlRef = useRef<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [preview, setPreview] = useState<FocusPreviewState>(EMPTY_PREVIEW)
  const [metaExpanded, setMetaExpanded] = useState(false)
  const [refreshNonce, setRefreshNonce] = useState(0)

  useEffect(() => {
    setMetaExpanded(false)
  }, [focus?.type, focus?.uri, focus?.title, focus?.note])

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
        previewUrlRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    const clearPreviewUrl = () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
        previewUrlRef.current = null
      }
    }

    const loadPreview = async () => {
      clearPreviewUrl()

      if (!focus) {
        setPreview(EMPTY_PREVIEW)
        setLoading(false)
        return
      }

      const parsedSshFileTarget = parseSSHFileTarget(focus.uri)

      if (!parsedSshFileTarget && (focus.type === 'mapped_app' || focus.type === 'url')) {
        setPreview({
          mode: 'web',
          title: focus.title || getMappedLinkTitle(focus.uri),
          iframeUrl: focus.uri,
          actionUrl: focus.uri,
          actionType: 'open',
        })
        setLoading(false)
        return
      }

      const target = parsedSshFileTarget
      if (!target) {
        setPreview({
          mode: 'download-only',
          title: focus.title || focus.uri,
          reason: '聚焦地址不是有效的 SSH 文件路径。',
        })
        setLoading(false)
        return
      }

      setLoading(true)
      setPreview({
        mode: 'text',
        title: focus.title || getFileName(target.path),
        actionUrl: buildSSHFileDownloadUrl(target.envId, target.path),
        actionType: 'download',
      })

      try {
        const probeResult = await fetchSSHFilePreviewProbe(target.envId, target.path)
        const probeMeta = extractSSHFileMeta(probeResult.response)
        const decision = decidePreview(probeMeta)
        const effectiveDecision =
          decision.type === 'preview-text' && isHtmlLikeFile(target.path, probeMeta.fileName)
            ? { type: 'preview-html' as const }
            : decision.type === 'preview-text' && isMarkdownLikeFile(target.path, probeMeta.fileName)
              ? { type: 'preview-markdown' as const }
              : decision

        if (effectiveDecision.type === 'download-only') {
          if (!cancelled) {
            setPreview({
              mode: 'download-only',
              title: focus.title || getFileName(target.path),
              reason: effectiveDecision.reason,
              actionUrl: buildSSHFileDownloadUrl(target.envId, target.path),
              actionType: 'download',
            })
          }
          return
        }

        const fullResult = await downloadSSHFileBlob(target.envId, target.path)
        const fullMeta = extractSSHFileMeta(fullResult.response)
        const resolvedTitle = focus.title || getFileName(target.path, fullMeta.fileName || probeMeta.fileName)

        if (effectiveDecision.type === 'preview-text') {
          const textContent = await fullResult.blob.text()
          if (!cancelled) {
            setPreview({
              mode: 'text',
              title: resolvedTitle,
              textContent,
              actionUrl: buildSSHFileDownloadUrl(target.envId, target.path),
              actionType: 'download',
            })
          }
          return
        }

        if (effectiveDecision.type === 'preview-markdown') {
          const textContent = await fullResult.blob.text()
          if (!cancelled) {
            setPreview({
              mode: 'markdown',
              title: resolvedTitle,
              textContent,
              actionUrl: buildSSHFileDownloadUrl(target.envId, target.path),
              actionType: 'download',
            })
          }
          return
        }

        if (effectiveDecision.type === 'preview-html') {
          const textContent = await fullResult.blob.text()
          const objectUrl = createHtmlPreviewObjectUrl(fullResult.blob)
          previewUrlRef.current = objectUrl
          if (!cancelled) {
            setPreview({
              mode: 'html',
              title: resolvedTitle,
              textContent,
              objectUrl,
              actionUrl: buildSSHFileDownloadUrl(target.envId, target.path),
              actionType: 'download',
            })
          }
          return
        }

        const objectUrl = URL.createObjectURL(fullResult.blob)
        previewUrlRef.current = objectUrl
        if (!cancelled) {
          setPreview({
            mode: effectiveDecision.type === 'preview-image' ? 'image' : 'pdf',
            title: resolvedTitle,
            objectUrl,
            actionUrl: buildSSHFileDownloadUrl(target.envId, target.path),
            actionType: 'download',
          })
        }
      } catch (error) {
        if (!cancelled) {
          setPreview({
            mode: 'download-only',
            title: focus.title || getFileName(target.path),
            reason: error instanceof Error ? error.message : '文件预览加载失败。',
            actionUrl: buildSSHFileDownloadUrl(target.envId, target.path),
            actionType: 'download',
          })
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void loadPreview()

    return () => {
      cancelled = true
    }
  }, [focus, refreshNonce])

  if (!focus) {
    return (
      <Stack
        sx={{
          height: '100%',
          minHeight: 240,
          alignItems: 'center',
          justifyContent: 'center',
          px: 1,
        }}
      >
        <Stack
          spacing={1.25}
          sx={{
            width: '100%',
            maxWidth: 360,
            borderRadius: 2.5,
            border: '1px dashed',
            borderColor: 'divider',
            backgroundColor: 'background.paper',
            alignItems: 'center',
            textAlign: 'center',
            py: 3,
            px: 2,
          }}
        >
          <CenterFocusWeak sx={{ fontSize: 28, color: 'text.secondary' }} />
          <Typography variant="subtitle1" sx={{ fontWeight: 600, color: 'text.primary' }}>
            还没有聚焦内容
          </Typography>
          <Typography variant="body2" color="text.secondary">
            在对话中点击“聚焦”或预览窗口中的聚焦图标后，这里会展示目标资源。
          </Typography>
        </Stack>
      </Stack>
    )
  }

  return (
    <Stack spacing={compact ? 0 : 2} sx={{ height: '100%', minHeight: 0 }}>
      {!compact && (
        <Stack spacing={1} sx={{ flexShrink: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600, wordBreak: 'break-word', flex: 1, minWidth: 0 }}>
            {focus.title || preview.title || '聚焦内容'}
          </Typography>
          <Stack direction="row" spacing={0.5} alignItems="center">
            <IconButton
              size="small"
              onClick={() => setRefreshNonce((prev) => prev + 1)}
              aria-label="刷新聚焦预览"
              title="刷新"
              disabled={loading}
            >
              <Refresh fontSize="small" />
            </IconButton>
            <IconButton
              size="small"
              onClick={() => setMetaExpanded((prev) => !prev)}
              aria-label={metaExpanded ? '收起信息' : '展开信息'}
            >
              {metaExpanded ? <ExpandLess fontSize="small" /> : <ExpandMore fontSize="small" />}
            </IconButton>
          </Stack>
        </Box>

        <Collapse in={metaExpanded}>
          <Stack spacing={1} sx={{ pt: 0.25 }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
              <Chip size="small" label={getFocusTypeLabel(focus.type)} />
              {preview.actionUrl && (
                <Button
                  size="small"
                  startIcon={preview.actionType === 'download' ? <DownloadOutlined fontSize="small" /> : <OpenInNew fontSize="small" />}
                  onClick={() => {
                    if (preview.actionType === 'download') {
                      triggerDownload(preview.actionUrl!)
                      return
                    }
                    window.open(preview.actionUrl!, '_blank', 'noopener,noreferrer')
                  }}
                >
                  {preview.actionType === 'download' ? '下载' : '新页面打开'}
                </Button>
              )}
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-all' }}>
              {focus.uri}
            </Typography>
            {focus.note && (
              <Typography variant="body2" color="text.secondary">
                {focus.note}
              </Typography>
            )}
          </Stack>
        </Collapse>
      </Stack>
      )}

      {loading && <LinearProgress />}

      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          borderRadius: compact ? 0 : 2,
          border: compact ? 'none' : '1px solid',
          borderColor: compact ? 'transparent' : 'divider',
          overflow: 'hidden',
          bgcolor: 'background.paper',
        }}
      >
        <LinkPreviewBody
          mode={preview.mode}
          loading={loading}
          textContent={preview.textContent}
          objectUrl={preview.objectUrl}
          iframeUrl={preview.iframeUrl}
          reason={preview.reason}
          disableInternalFrame
        />
      </Box>
    </Stack>
  )
}
