/**
 * ContentBlock 组件
 * 用于显示 AI 的正文回复内容（content）
 */

import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react'
import { Box, Dialog, DialogContent, DialogTitle, IconButton, Stack, Tooltip } from '@mui/material'
import ZoomOut from '@mui/icons-material/ZoomOut'
import ZoomIn from '@mui/icons-material/ZoomIn'
import RestartAlt from '@mui/icons-material/RestartAlt'
import Close from '@mui/icons-material/Close'
import { escapeRawHtmlTags } from '../common/markdownUtils'
import { FilePreviewDialog } from '../link-dialogs/FilePreviewDialog'
import { ExternalLinkSafetyDialog } from '../link-dialogs/ExternalLinkSafetyDialog'
import { useLinkHandler } from '../../features/link-handler/useLinkHandler'

const MarkdownRenderer = lazy(async () => {
  const mod = await import('../common/MarkdownRenderer')
  return { default: mod.MarkdownRenderer }
})

interface ContentBlockProps {
  /** 正文内容 */
  content: string
  /** 是否处于流式渲染中 */
  isStreaming?: boolean
  /** 是否启用 Markdown 渲染 */
  renderMarkdown?: boolean
}

const PREVIEW_PADDING = 24
const STREAM_RENDER_BATCH_MS = 80

let contentBlockDiagnosticId = 0

function splitStableMermaidPrefix(markdown: string): { stablePrefix: string; streamingSuffix: string } | null {
  const mermaidBlockPattern = /```mermaid[^\n]*\n[\s\S]*?```/g
  let lastClosedBlock: RegExpExecArray | null = null

  while (true) {
    const match = mermaidBlockPattern.exec(markdown)
    if (!match) {
      break
    }
    lastClosedBlock = match
  }

  if (!lastClosedBlock || lastClosedBlock.index === undefined) {
    return null
  }

  const blockEnd = lastClosedBlock.index + lastClosedBlock[0].length
  if (blockEnd >= markdown.length) {
    return null
  }

  const stablePrefix = markdown.slice(0, blockEnd)
  const streamingSuffix = markdown.slice(blockEnd)
  if (!streamingSuffix.trim()) {
    return null
  }

  return { stablePrefix, streamingSuffix }
}

function extractClosedMermaidSources(markdown: string): string[] {
  const sources: string[] = []
  const mermaidBlockPattern = /```mermaid[^\n]*\n([\s\S]*?)```/g

  while (true) {
    const match = mermaidBlockPattern.exec(markdown)
    if (!match) {
      break
    }
    sources.push((match[1] || '').trim())
  }

  return sources
}

export const ContentBlock = memo(function ContentBlock({ content, isStreaming = false, renderMarkdown = true }: ContentBlockProps) {
  const {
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
  } = useLinkHandler()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const previewViewportRef = useRef<HTMLDivElement | null>(null)
  const previewCanvasRef = useRef<HTMLDivElement | null>(null)
  const transformRef = useRef({ x: 0, y: 0, scale: 1 })
  const frameRef = useRef(0)
  const previewDraggingRef = useRef(false)
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchGestureRef = useRef<{
    startDistance: number
    startScale: number
    startCenter: { x: number; y: number }
    startOffset: { x: number; y: number }
  } | null>(null)
  const [viewerOpen, setViewerOpen] = useState(false)
  const [viewerHtml, setViewerHtml] = useState('')
  const [streamRenderContent, setStreamRenderContent] = useState(content)
  const pendingStreamContentRef = useRef(content)
  const streamFlushTimerRef = useRef<number | null>(null)
  const streamdownWidthKey = 0
  const diagnosticIdRef = useRef(0)
  const dragPointerRef = useRef<{ id: number; x: number; y: number } | null>(null)
  const displayedContent = isStreaming ? streamRenderContent : content
  const markdownContent = useMemo(() => escapeRawHtmlTags(displayedContent), [displayedContent])
  const mermaidSources = useMemo(() => extractClosedMermaidSources(markdownContent), [markdownContent])
  const streamingMermaidSplit = useMemo(() => {
    if (!isStreaming || !renderMarkdown) {
      return null
    }
    return splitStableMermaidPrefix(markdownContent)
  }, [isStreaming, markdownContent, renderMarkdown])
  const stableMermaidPrefixNode = useMemo(() => {
    if (!streamingMermaidSplit) {
      return null
    }

    return (
      <MarkdownRenderer
        content={streamingMermaidSplit.stablePrefix}
        isStreaming={false}
        streamKey={`streamdown-stable-${streamdownWidthKey}`}
      />
    )
  }, [streamingMermaidSplit?.stablePrefix, streamdownWidthKey])
  const shouldRenderMarkdown = renderMarkdown
  const shouldEnhanceMarkdown = renderMarkdown && !isStreaming
  const markdownFallbackSx = {
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    fontSize: '0.95rem',
    lineHeight: 1.6,
  }

  if (diagnosticIdRef.current === 0) {
    contentBlockDiagnosticId += 1
    diagnosticIdRef.current = contentBlockDiagnosticId
  }

  useEffect(() => {
    if (!isStreaming) {
      if (streamFlushTimerRef.current) {
        window.clearTimeout(streamFlushTimerRef.current)
        streamFlushTimerRef.current = null
      }
      pendingStreamContentRef.current = content
      setStreamRenderContent(content)
      return
    }

    pendingStreamContentRef.current = content
    if (streamFlushTimerRef.current) {
      return
    }

    streamFlushTimerRef.current = window.setTimeout(() => {
      streamFlushTimerRef.current = null
      setStreamRenderContent(pendingStreamContentRef.current)
    }, STREAM_RENDER_BATCH_MS)
  }, [content, isStreaming])

  useEffect(() => {
    return () => {
      if (streamFlushTimerRef.current) {
        window.clearTimeout(streamFlushTimerRef.current)
        streamFlushTimerRef.current = null
      }
    }
  }, [])

  const clampScale = (value: number) => {
    const minScale = 0.6
    const maxScale = 6
    return Math.min(maxScale, Math.max(minScale, value))
  }

  const applyPreviewTransform = () => {
    const canvas = previewCanvasRef.current
    if (!canvas) return
    const { x, y, scale } = transformRef.current
    const snappedX = Math.round(x)
    const snappedY = Math.round(y)
    const normalizedScale = Math.round(scale * 1000) / 1000
    canvas.style.transform = `translate(${snappedX}px, ${snappedY}px) scale(${normalizedScale})`
  }

  const schedulePreviewTransform = () => {
    if (frameRef.current) return
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = 0
      applyPreviewTransform()
    })
  }

  const resetPreviewTransform = () => {
    transformRef.current = { x: 0, y: 0, scale: 1 }
    applyPreviewTransform()
  }

  const zoomAroundLocalPoint = (anchorX: number, anchorY: number, targetScale: number) => {
    const prevScale = Math.max(0.001, transformRef.current.scale)
    const clampedScale = clampScale(targetScale)
    const contentX = (anchorX - transformRef.current.x) / prevScale
    const contentY = (anchorY - transformRef.current.y) / prevScale

    transformRef.current.scale = clampedScale
    transformRef.current.x = anchorX - contentX * clampedScale
    transformRef.current.y = anchorY - contentY * clampedScale
    schedulePreviewTransform()
  }

  const zoomByViewportCenter = (deltaScale: number) => {
    const viewport = previewViewportRef.current
    if (!viewport) {
      transformRef.current.scale = clampScale(transformRef.current.scale + deltaScale)
      schedulePreviewTransform()
      return
    }

    const anchorX = viewport.clientWidth / 2 - PREVIEW_PADDING
    const anchorY = viewport.clientHeight / 2 - PREVIEW_PADDING
    zoomAroundLocalPoint(anchorX, anchorY, transformRef.current.scale + deltaScale)
  }

  const zoomByViewportClientPoint = (clientX: number, clientY: number, deltaScale: number) => {
    const viewport = previewViewportRef.current
    if (!viewport) {
      transformRef.current.scale = clampScale(transformRef.current.scale + deltaScale)
      schedulePreviewTransform()
      return
    }

    const rect = viewport.getBoundingClientRect()
    const anchorX = clientX - rect.left - PREVIEW_PADDING
    const anchorY = clientY - rect.top - PREVIEW_PADDING
    zoomAroundLocalPoint(anchorX, anchorY, transformRef.current.scale + deltaScale)
  }

  const setPreviewDragging = (isDragging: boolean) => {
    previewDraggingRef.current = isDragging
    const viewport = previewViewportRef.current
    if (viewport) {
      viewport.style.cursor = isDragging ? 'grabbing' : 'grab'
    }
  }

  const getPointerSnapshot = () => Array.from(activePointersRef.current.values())

  const getPointerDistance = (first: { x: number; y: number }, second: { x: number; y: number }) => {
    return Math.hypot(second.x - first.x, second.y - first.y)
  }

  const getPointerCenter = (first: { x: number; y: number }, second: { x: number; y: number }) => {
    return {
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
    }
  }

  const getPreviewLocalPoint = (clientX: number, clientY: number) => {
    const viewport = previewViewportRef.current
    if (!viewport) {
      return { x: clientX, y: clientY }
    }

    const rect = viewport.getBoundingClientRect()
    return {
      x: clientX - rect.left - PREVIEW_PADDING,
      y: clientY - rect.top - PREVIEW_PADDING,
    }
  }

  const openViewer = (mermaidNode: HTMLElement) => {
    const svg = mermaidNode.querySelector('svg')
    if (svg) {
      const previewSvg = svg.cloneNode(true) as SVGSVGElement
      previewSvg.removeAttribute('style')
      previewSvg.removeAttribute('width')
      previewSvg.removeAttribute('height')
      previewSvg.style.maxWidth = '100%'
      previewSvg.style.maxHeight = '100%'
      previewSvg.style.width = '100%'
      previewSvg.style.height = '100%'

      const vb = previewSvg.viewBox?.baseVal
      if (vb && vb.width > 0 && vb.height > 0) {
        previewSvg.setAttribute('width', '100%')
        previewSvg.setAttribute('height', '100%')
        previewSvg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
      }

      setViewerHtml(previewSvg.outerHTML)
    } else {
      setViewerHtml(mermaidNode.innerHTML)
    }
    resetPreviewTransform()
    setViewerOpen(true)
  }

  const rebuildSingleMermaidBlock = async (block: HTMLElement, source: string, mermaidIndex: number) => {
    const mermaidNode = block.querySelector<HTMLElement>('[data-streamdown="mermaid"]')
    if (!mermaidNode || !source.trim()) {
      return
    }

    if (mermaidNode.dataset.rebuilding === 'true') {
      return
    }

    mermaidNode.dataset.rebuilding = 'true'
    const originalOpacity = mermaidNode.style.opacity
    mermaidNode.style.opacity = '0.65'

    try {
      const mermaidModule = await import('mermaid')
      const mermaidApi = mermaidModule.default
      mermaidApi.initialize({ startOnLoad: false })

      const renderId = `manual-mermaid-${diagnosticIdRef.current}-${mermaidIndex}-${Date.now()}`
      const result = await mermaidApi.render(renderId, source)
      mermaidNode.innerHTML = result.svg
      if (typeof result.bindFunctions === 'function') {
        result.bindFunctions(mermaidNode)
      }

      const svg = mermaidNode.querySelector('svg')
      if (svg) {
        svg.removeAttribute('width')
        svg.removeAttribute('height')
        svg.style.width = '100%'
        svg.style.maxWidth = '100%'
        svg.style.height = 'auto'
      }

    } catch {
    } finally {
      mermaidNode.dataset.rebuilding = 'false'
      mermaidNode.style.opacity = originalOpacity
    }
  }

  useEffect(() => {
    if (!viewerOpen) return
    const id = window.requestAnimationFrame(() => {
      resetPreviewTransform()
    })
    return () => {
      window.cancelAnimationFrame(id)
    }
  }, [viewerOpen, viewerHtml])

  useEffect(() => {
    if (!shouldEnhanceMarkdown) return

    const root = containerRef.current
    if (!root) return

    let debounceTimer = 0

    const syncMermaidViewButtons = () => {
      const blocks = root.querySelectorAll<HTMLElement>('[data-streamdown="mermaid-block"]')

      blocks.forEach((block, index) => {
        const header = block.firstElementChild as HTMLElement | null
        if (!header) return

        let host = header.querySelector<HTMLElement>('[data-mermaid-view-action-host="true"]')
        if (!host) {
          host = document.createElement('span')
          host.dataset.mermaidViewActionHost = 'true'
          host.style.marginLeft = 'auto'
          host.style.display = 'inline-flex'
          host.style.alignItems = 'center'
          host.style.gap = '6px'
          header.appendChild(host)
        }

        let button = host.querySelector<HTMLButtonElement>('button[data-mermaid-view-action="true"]')
        if (!button) {
          button = document.createElement('button')
          button.type = 'button'
          button.dataset.mermaidViewAction = 'true'
          button.style.border = '1px solid rgba(0,0,0,0.2)'
          button.style.borderRadius = '999px'
          button.style.padding = '2px 8px'
          button.style.fontSize = '11px'
          button.style.lineHeight = '16px'
          button.style.background = '#FFFFFF'
          button.style.color = '#1f1f1f'
          button.style.cursor = 'pointer'
          host.appendChild(button)
        }

        const nextLabel = '查看'
        if (button.textContent !== nextLabel) {
          button.textContent = nextLabel
        }
        button.onclick = () => {
          const mermaidNode = block.querySelector<HTMLElement>('[data-streamdown="mermaid"]')
          if (!mermaidNode) return
          openViewer(mermaidNode)
        }

        let rebuildButton = host.querySelector<HTMLButtonElement>('button[data-mermaid-rebuild-action="true"]')
        if (!rebuildButton) {
          rebuildButton = document.createElement('button')
          rebuildButton.type = 'button'
          rebuildButton.dataset.mermaidRebuildAction = 'true'
          rebuildButton.style.border = '1px solid rgba(0,0,0,0.2)'
          rebuildButton.style.borderRadius = '999px'
          rebuildButton.style.padding = '2px 8px'
          rebuildButton.style.fontSize = '11px'
          rebuildButton.style.lineHeight = '16px'
          rebuildButton.style.background = '#FFFFFF'
          rebuildButton.style.color = '#1f1f1f'
          rebuildButton.style.cursor = 'pointer'
          host.appendChild(rebuildButton)
        }

        const rebuildLabel = '重建'
        if (rebuildButton.textContent !== rebuildLabel) {
          rebuildButton.textContent = rebuildLabel
        }
        rebuildButton.onclick = () => {
          const source = mermaidSources[index] || ''
          void rebuildSingleMermaidBlock(block, source, index)
        }
      })
    }

    syncMermaidViewButtons()

    const scheduleSync = () => {
      if (debounceTimer) {
        window.clearTimeout(debounceTimer)
      }
      debounceTimer = window.setTimeout(() => {
        syncMermaidViewButtons()
      }, 80)
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'childList' && (mutation.addedNodes.length > 0 || mutation.removedNodes.length > 0)) {
          scheduleSync()
          break
        }
      }
    })

    observer.observe(root, {
      childList: true,
      subtree: true,
    })

    return () => {
      observer.disconnect()
      if (debounceTimer) {
        window.clearTimeout(debounceTimer)
      }
    }
  }, [isStreaming, mermaidSources, renderMarkdown, shouldEnhanceMarkdown])

  const handlePreviewPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    event.currentTarget.setPointerCapture(event.pointerId)

    const pointers = getPointerSnapshot()
    if (pointers.length === 1) {
      dragPointerRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
      pinchGestureRef.current = null
      setPreviewDragging(true)
      return
    }

    if (pointers.length === 2) {
      const [first, second] = pointers
      const center = getPointerCenter(first, second)
      const localCenter = getPreviewLocalPoint(center.x, center.y)
      pinchGestureRef.current = {
        startDistance: getPointerDistance(first, second),
        startScale: transformRef.current.scale,
        startCenter: localCenter,
        startOffset: { x: transformRef.current.x, y: transformRef.current.y },
      }
      dragPointerRef.current = null
      setPreviewDragging(false)
    }
  }

  const handlePreviewPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(event.pointerId)) return

    activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const pointers = getPointerSnapshot()

    if (pointers.length >= 2 && pinchGestureRef.current) {
      const [first, second] = pointers
      const currentDistance = getPointerDistance(first, second)
      const currentCenter = getPointerCenter(first, second)
      const currentLocalCenter = getPreviewLocalPoint(currentCenter.x, currentCenter.y)
      const startDistance = Math.max(1, pinchGestureRef.current.startDistance)
      const nextScale = clampScale(
        pinchGestureRef.current.startScale * (currentDistance / startDistance),
      )

      const anchorContentX =
        (pinchGestureRef.current.startCenter.x - pinchGestureRef.current.startOffset.x) /
        pinchGestureRef.current.startScale
      const anchorContentY =
        (pinchGestureRef.current.startCenter.y - pinchGestureRef.current.startOffset.y) /
        pinchGestureRef.current.startScale

      transformRef.current.scale = nextScale
      transformRef.current.x = currentLocalCenter.x - anchorContentX * nextScale
      transformRef.current.y = currentLocalCenter.y - anchorContentY * nextScale
      schedulePreviewTransform()
      return
    }

    if (!dragPointerRef.current || dragPointerRef.current.id !== event.pointerId) return
    const deltaX = event.clientX - dragPointerRef.current.x
    const deltaY = event.clientY - dragPointerRef.current.y
    dragPointerRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    transformRef.current.x += deltaX
    transformRef.current.y += deltaY
    schedulePreviewTransform()
  }

  const handlePreviewPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId)

    if (dragPointerRef.current?.id === event.pointerId) {
      dragPointerRef.current = null
      setPreviewDragging(false)
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }

    const pointers = getPointerSnapshot()
    if (pointers.length === 1) {
      const remainingPointerId = Array.from(activePointersRef.current.keys())[0]
      const remainingPointer = activePointersRef.current.get(remainingPointerId)
      pinchGestureRef.current = null
      if (remainingPointer) {
        dragPointerRef.current = { id: remainingPointerId, x: remainingPointer.x, y: remainingPointer.y }
        setPreviewDragging(true)
      }
      return
    }

    if (pointers.length === 0) {
      pinchGestureRef.current = null
      setPreviewDragging(false)
    }
  }

  useEffect(() => {
    if (!viewerOpen) return

    const viewport = previewViewportRef.current
    if (!viewport) return

    const onNativeWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()

      if (event.ctrlKey) {
        // Trackpad pinch often appears as ctrl+wheel. Use cursor-centered zoom.
        const delta = Math.max(-0.35, Math.min(0.35, -event.deltaY * 0.01))
        zoomByViewportClientPoint(event.clientX, event.clientY, delta)
        return
      }

      const step = event.deltaY < 0 ? 0.12 : -0.12
      transformRef.current.scale = clampScale(transformRef.current.scale + step)
      schedulePreviewTransform()
    }

    viewport.addEventListener('wheel', onNativeWheel, { passive: false, capture: true })

    return () => {
      viewport.removeEventListener('wheel', onNativeWheel, { capture: true } as EventListenerOptions)
    }
  }, [viewerOpen])

  const closeViewer = () => {
    if (frameRef.current) {
      window.cancelAnimationFrame(frameRef.current)
      frameRef.current = 0
    }
    activePointersRef.current.clear()
    pinchGestureRef.current = null
    setViewerOpen(false)
    setPreviewDragging(false)
    dragPointerRef.current = null
  }

  const handleWheelCapture = (event: ReactWheelEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null
    if (!target) return

    // Streamdown Mermaid binds wheel-to-zoom and calls preventDefault.
    // Stop propagation for regular wheel so page vertical scroll remains usable.
    // Keep Ctrl+wheel available for optional zoom intent.
    if (target.closest('[data-streamdown="mermaid"]') && !event.ctrlKey) {
      event.stopPropagation()
    }
  }

  return (
    <>
      {shouldRenderMarkdown ? (
        <Box
          ref={containerRef}
          onClickCapture={handleContentClickCapture}
          onWheelCapture={handleWheelCapture}
        >
          {streamingMermaidSplit ? (
            <>
              <Suspense fallback={<Box sx={markdownFallbackSx}>{streamingMermaidSplit.stablePrefix}</Box>}>
                {stableMermaidPrefixNode}
              </Suspense>
              <Suspense fallback={<Box sx={markdownFallbackSx}>{streamingMermaidSplit.streamingSuffix}</Box>}>
                <MarkdownRenderer
                  content={streamingMermaidSplit.streamingSuffix}
                  isStreaming
                  streamKey={`streamdown-streaming-${streamdownWidthKey}`}
                />
              </Suspense>
            </>
          ) : (
            <Suspense fallback={<Box sx={markdownFallbackSx}>{content}</Box>}>
              <MarkdownRenderer
                content={markdownContent}
                isStreaming={isStreaming}
                streamKey={`streamdown-${streamdownWidthKey}`}
              />
            </Suspense>
          )}
        </Box>
      ) : (
        <Box
          sx={{
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontSize: '0.95rem',
            lineHeight: 1.6,
          }}
        >
          {content}
        </Box>
      )}

      <Dialog fullScreen open={viewerOpen} onClose={closeViewer}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          Mermaid 预览
          <Stack direction="row" spacing={0.5}>
            <Tooltip title="缩小">
              <IconButton
                size="small"
                color="inherit"
                onClick={() => {
                  zoomByViewportCenter(-0.2)
                }}
              >
                <ZoomOut fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title="放大">
              <IconButton
                size="small"
                color="inherit"
                onClick={() => {
                  zoomByViewportCenter(0.2)
                }}
              >
                <ZoomIn fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title="复位">
              <IconButton
                size="small"
                color="inherit"
                onClick={() => {
                  resetPreviewTransform()
                }}
              >
                <RestartAlt fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title="关闭">
              <IconButton size="small" color="inherit" onClick={closeViewer}>
                <Close fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
        </DialogTitle>
        <DialogContent sx={{ p: 0, backgroundColor: '#F8F4FB' }}>
          <Box
            ref={previewViewportRef}
            onPointerDown={handlePreviewPointerDown}
            onPointerMove={handlePreviewPointerMove}
            onPointerUp={handlePreviewPointerUp}
            onPointerCancel={handlePreviewPointerUp}
            sx={{
              width: '100%',
              height: '100%',
              overflow: 'hidden',
              touchAction: 'none',
              cursor: 'grab',
              userSelect: 'none',
              position: 'relative',
            }}
          >
            <Box
              ref={previewCanvasRef}
              sx={{
                position: 'absolute',
                inset: PREVIEW_PADDING,
                transform: 'translate(0px, 0px) scale(1)',
                transformOrigin: '0 0',
                '& svg': {
                  width: '100%',
                  height: '100%',
                  maxWidth: '100%',
                  maxHeight: '100%',
                  shapeRendering: 'geometricPrecision',
                  textRendering: 'geometricPrecision',
                },
              }}
              dangerouslySetInnerHTML={{ __html: viewerHtml }}
            />
          </Box>
        </DialogContent>
      </Dialog>

      <FilePreviewDialog
        open={fileDialog.open}
        loading={loading}
        downloadLoading={downloadLoading}
        canDownload={Boolean(fileDialog.target || fileDialog.actionUrl)}
        mode={fileDialog.mode}
        title={fileDialog.title}
        textContent={fileDialog.textContent}
        objectUrl={fileDialog.objectUrl}
        iframeUrl={fileDialog.iframeUrl}
        engines={fileDialog.engines}
        activeEngine={fileDialog.activeEngine}
        reason={fileDialog.reason}
        actionLabel={fileDialog.actionLabel}
        onRefresh={handleRefreshCurrent}
        onSwitchEngine={handleSwitchPreviewEngine}
        onFocusResource={handleFocusCurrentResource}
        onClose={closeFileDialog}
        onDownload={handleDownloadCurrent}
      />

      <ExternalLinkSafetyDialog
        open={externalDialog.open}
        url={externalDialog.url}
        onClose={closeExternalDialog}
        onConfirmOpen={confirmOpenExternalLink}
      />
    </>
  )
})

export default memo(ContentBlock)
