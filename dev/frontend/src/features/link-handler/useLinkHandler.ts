import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { ApiError } from '../../api/client'
import {
  buildSSHFileDownloadUrl,
  downloadSSHFileBlob,
  extractSSHFileMeta,
  fetchSSHFilePreviewProbe,
} from '../../api/services/sshFileService'
import { parseSSHFileTarget } from './sshPathParser'
import { classifyLink } from './urlClassifier'
import { decidePreview } from './previewStrategies'
import type { PreviewEngine, PreviewMode, SSHFileTarget } from './types'

interface FileDialogState {
  open: boolean
  mode: PreviewMode
  engines: PreviewEngine[]
  activeEngine?: PreviewEngine
  title: string
  reason?: string
  textContent?: string
  objectUrl?: string
  iframeUrl?: string
  target?: SSHFileTarget
  blob?: Blob
  actionLabel?: string
  actionUrl?: string
  resourceUri?: string
}

interface ExternalDialogState {
  open: boolean
  url: string
}

const EMPTY_FILE_DIALOG: FileDialogState = {
  open: false,
  mode: 'download-only',
  engines: [],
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

function getPreviewEngineConfig(mode: PreviewMode): { engines: PreviewEngine[]; activeEngine?: PreviewEngine } {
  if (mode === 'html') {
    return { engines: ['html-iframe', 'source'], activeEngine: 'html-iframe' }
  }
  if (mode === 'web') {
    return { engines: ['web-iframe'], activeEngine: 'web-iframe' }
  }
  if (mode === 'markdown') {
    return { engines: ['markdown-render', 'source'], activeEngine: 'markdown-render' }
  }
  if (mode === 'text') {
    return { engines: ['source'], activeEngine: 'source' }
  }
  if (mode === 'image') {
    return { engines: ['image'], activeEngine: 'image' }
  }
  if (mode === 'pdf') {
    return { engines: ['pdf'], activeEngine: 'pdf' }
  }
  return { engines: [] }
}

function getFileName(path: string, fallback?: string): string {
  if (fallback) return fallback
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] || 'download'
}

function getMappedLinkTitle(url: URL): string {
  const path = `${url.pathname}${url.search}${url.hash}`
  return path && path !== '/' ? `${url.hostname}${path}` : url.hostname
}

function saveBlob(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = filename
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(objectUrl)
}

function triggerNativeDownload(url: string) {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
}

function createHtmlPreviewObjectUrl(blob: Blob): string {
  const htmlBlob = new Blob([blob], { type: 'text/html;charset=utf-8' })
  return URL.createObjectURL(htmlBlob)
}

function appendRefreshStamp(urlText: string): string {
  try {
    const url = new URL(urlText)
    url.searchParams.set('_higo_refresh', String(Date.now()))
    return url.toString()
  } catch {
    return urlText
  }
}

function buildFocusPrompt(title: string, resourceUri: string): string {
  return [
    '请聚焦到这个资源。',
    `资源标题: ${title}`,
    `资源地址: ${resourceUri}`,
  ].join('\n')
}

function getApiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 401) return '登录已过期，请重新登录后重试。'
    if (error.code === 403) return '你没有权限访问该文件。'
    if (error.code === 404) return '目标文件不存在或已被删除。'
    if (error.code === 413) return '文件过大，当前无法预览，但仍可下载。'
    if (error.code === 415) return '该文件类型不支持预览。'
  }

  return error instanceof Error ? error.message : '文件处理失败，请稍后重试。'
}

export function useLinkHandler() {
  const previewUrlRef = useRef<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [downloadLoading, setDownloadLoading] = useState(false)
  const [fileDialog, setFileDialog] = useState<FileDialogState>(EMPTY_FILE_DIALOG)
  const [externalDialog, setExternalDialog] = useState<ExternalDialogState>({ open: false, url: '' })

  const clearPreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      clearPreviewUrl()
    }
  }, [clearPreviewUrl])

  const openDownloadOnlyDialog = useCallback((target: SSHFileTarget, reason: string) => {
    clearPreviewUrl()
    setFileDialog({
      open: true,
      mode: 'download-only',
      engines: [],
      title: getFileName(target.path),
      reason,
      target,
      resourceUri: buildSSHFileDownloadUrl(target.envId, target.path),
    })
  }, [clearPreviewUrl])

  const handleSSHFileLink = useCallback(async (href: string) => {
    const target = parseSSHFileTarget(href)
    if (!target) {
      return
    }

    clearPreviewUrl()
    setFileDialog({
      open: true,
      mode: 'text',
      ...getPreviewEngineConfig('text'),
      title: getFileName(target.path),
      target,
      resourceUri: href,
    })
    setLoading(true)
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
        openDownloadOnlyDialog(target, effectiveDecision.reason)
        return
      }

      if (effectiveDecision.type === 'preview-html') {
        const fullResult = await downloadSSHFileBlob(target.envId, target.path)
        const fullMeta = extractSSHFileMeta(fullResult.response)
        const resolvedTitle = getFileName(target.path, fullMeta.fileName || probeMeta.fileName)
        const textContent = await fullResult.blob.text()
        const objectUrl = createHtmlPreviewObjectUrl(fullResult.blob)

        clearPreviewUrl()
        previewUrlRef.current = objectUrl
        setFileDialog({
          open: true,
          mode: 'html',
          ...getPreviewEngineConfig('html'),
          title: resolvedTitle,
          textContent,
          objectUrl,
          target,
          blob: fullResult.blob,
          resourceUri: href,
        })
        return
      }

      const fullResult = await downloadSSHFileBlob(target.envId, target.path)
      const fullMeta = extractSSHFileMeta(fullResult.response)
      const resolvedTitle = getFileName(target.path, fullMeta.fileName || probeMeta.fileName)

      if (effectiveDecision.type === 'preview-text') {
        const textContent = await fullResult.blob.text()
        clearPreviewUrl()
        setFileDialog({
          open: true,
          mode: 'text',
          ...getPreviewEngineConfig('text'),
          title: resolvedTitle,
          textContent,
          target,
          blob: fullResult.blob,
          resourceUri: href,
        })
        return
      }

      if (effectiveDecision.type === 'preview-markdown') {
        const textContent = await fullResult.blob.text()
        clearPreviewUrl()
        setFileDialog({
          open: true,
          mode: 'markdown',
          ...getPreviewEngineConfig('markdown'),
          title: resolvedTitle,
          textContent,
          target,
          blob: fullResult.blob,
          resourceUri: href,
        })
        return
      }

      clearPreviewUrl()
      const objectUrl = URL.createObjectURL(fullResult.blob)
      previewUrlRef.current = objectUrl

      setFileDialog({
        open: true,
        mode: effectiveDecision.type === 'preview-image' ? 'image' : 'pdf',
        ...getPreviewEngineConfig(effectiveDecision.type === 'preview-image' ? 'image' : 'pdf'),
        title: resolvedTitle,
        objectUrl,
        target,
        blob: fullResult.blob,
        resourceUri: href,
      })
    } catch (error) {
      const message = getApiErrorMessage(error)
      if (error instanceof ApiError && (error.code === 401 || error.code === 403 || error.code === 404)) {
        clearPreviewUrl()
        setFileDialog({
          open: true,
          mode: 'download-only',
          engines: [],
          title: getFileName(target.path),
          reason: message,
          resourceUri: href,
        })
      } else {
        openDownloadOnlyDialog(target, message)
      }
    } finally {
      setLoading(false)
    }
  }, [clearPreviewUrl, openDownloadOnlyDialog])

  const handleContentClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null
    const anchor = target?.closest('a[href]') as HTMLAnchorElement | null
    if (!anchor) {
      return
    }

    const href = anchor.getAttribute('href')
    if (!href) {
      return
    }

    const parsed = classifyLink(href)
    if (!parsed) {
      return
    }

    event.preventDefault()

    if (parsed.kind === 'ssh-file') {
      void handleSSHFileLink(href)
      return
    }

    if (parsed.kind === 'mapped-link') {
      clearPreviewUrl()
      setFileDialog({
        open: true,
        mode: 'web',
        ...getPreviewEngineConfig('web'),
        title: getMappedLinkTitle(parsed.url),
        iframeUrl: parsed.url.toString(),
        actionLabel: '新页面打开',
        actionUrl: parsed.url.toString(),
        resourceUri: parsed.url.toString(),
      })
      return
    }

    setExternalDialog({
      open: true,
      url: parsed.url.toString(),
    })
  }, [handleSSHFileLink])

  const closeFileDialog = useCallback(() => {
    setDownloadLoading(false)
    clearPreviewUrl()
    setFileDialog(EMPTY_FILE_DIALOG)
  }, [clearPreviewUrl])

  const handleSwitchPreviewEngine = useCallback((engine: PreviewEngine) => {
    setFileDialog((prev) => {
      if (!prev.open || prev.engines.length === 0 || !prev.engines.includes(engine)) {
        return prev
      }
      return {
        ...prev,
        activeEngine: engine,
      }
    })
  }, [])

  const handleDownloadCurrent = useCallback(async () => {
    if (fileDialog.actionUrl) {
      window.open(fileDialog.actionUrl, '_blank', 'noopener,noreferrer')
      closeFileDialog()
      return
    }

    if (!fileDialog.target) {
      return
    }

    const target = fileDialog.target
    const filename = getFileName(target.path)

    setDownloadLoading(true)
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve())
    })

    if (fileDialog.blob) {
      saveBlob(fileDialog.blob, filename)
      closeFileDialog()
      return
    }

    triggerNativeDownload(buildSSHFileDownloadUrl(target.envId, target.path))
    closeFileDialog()
  }, [closeFileDialog, fileDialog.actionUrl, fileDialog.blob, fileDialog.target])

  const handleRefreshCurrent = useCallback(async () => {
    if (!fileDialog.open) {
      return
    }

    const resourceUri = fileDialog.resourceUri || fileDialog.actionUrl
    if (!resourceUri) {
      return
    }

    const parsed = classifyLink(resourceUri)
    if (parsed?.kind === 'ssh-file') {
      await handleSSHFileLink(resourceUri)
      return
    }

    if (parsed?.kind === 'mapped-link') {
      setFileDialog((prev) => ({
        ...prev,
        iframeUrl: appendRefreshStamp(parsed.url.toString()),
      }))
      return
    }

    setFileDialog((prev) => ({
      ...prev,
      iframeUrl: prev.iframeUrl ? appendRefreshStamp(prev.iframeUrl) : prev.iframeUrl,
      objectUrl: prev.objectUrl,
    }))
  }, [fileDialog.actionUrl, fileDialog.open, fileDialog.resourceUri, handleSSHFileLink])

  const handleFocusCurrentResource = useCallback(() => {
    if (!fileDialog.open) {
      return
    }

    const resourceUri = fileDialog.resourceUri || fileDialog.actionUrl
    if (!resourceUri) {
      return
    }

    const prompt = buildFocusPrompt(fileDialog.title || '未命名资源', resourceUri)
    window.dispatchEvent(
      new CustomEvent('session:requestSendMessage', {
        detail: {
          content: prompt,
          source: 'preview_focus',
        },
      }),
    )
    closeFileDialog()
  }, [closeFileDialog, fileDialog.actionUrl, fileDialog.open, fileDialog.resourceUri, fileDialog.title])

  const closeExternalDialog = useCallback(() => {
    setExternalDialog({ open: false, url: '' })
  }, [])

  const confirmOpenExternalLink = useCallback(() => {
    if (externalDialog.url) {
      window.open(externalDialog.url, '_blank', 'noopener,noreferrer')
    }
    closeExternalDialog()
  }, [closeExternalDialog, externalDialog.url])

  return useMemo(() => ({
    loading,
    downloadLoading,
    fileDialog,
    externalDialog,
    handleContentClickCapture,
    closeFileDialog,
    handleSwitchPreviewEngine,
    handleDownloadCurrent,
    handleRefreshCurrent,
    handleFocusCurrentResource,
    closeExternalDialog,
    confirmOpenExternalLink,
  }), [
    loading,
    downloadLoading,
    fileDialog,
    externalDialog,
    handleContentClickCapture,
    closeFileDialog,
    handleSwitchPreviewEngine,
    handleDownloadCurrent,
    handleRefreshCurrent,
    handleFocusCurrentResource,
    closeExternalDialog,
    confirmOpenExternalLink,
  ])
}
