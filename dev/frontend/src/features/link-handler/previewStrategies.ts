import type { FileMeta, PreviewDecision } from './types'

const TEXT_MIME_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
])

export const MAX_PREVIEW_BYTES = 8 * 1024 * 1024

interface PreviewStrategy {
  canHandle: (meta: FileMeta) => boolean
  decide: (meta: FileMeta) => PreviewDecision
}

const htmlStrategy: PreviewStrategy = {
  canHandle: (meta) => {
    const normalized = normalizeContentType(meta.contentType)
    return normalized === 'text/html' || normalized === 'application/xhtml+xml'
  },
  decide: () => ({ type: 'preview-html' }),
}

const markdownStrategy: PreviewStrategy = {
  canHandle: (meta) => {
    const normalized = normalizeContentType(meta.contentType)
    return normalized === 'text/markdown' || normalized === 'text/x-markdown' || normalized === 'application/markdown'
  },
  decide: () => ({ type: 'preview-markdown' }),
}

const textStrategy: PreviewStrategy = {
  canHandle: (meta) => {
    const normalized = normalizeContentType(meta.contentType)
    return normalized.startsWith('text/') || TEXT_MIME_TYPES.has(normalized)
  },
  decide: () => ({ type: 'preview-text' }),
}

const imageStrategy: PreviewStrategy = {
  canHandle: (meta) => normalizeContentType(meta.contentType).startsWith('image/'),
  decide: () => ({ type: 'preview-image' }),
}

const pdfStrategy: PreviewStrategy = {
  canHandle: (meta) => normalizeContentType(meta.contentType) === 'application/pdf',
  decide: () => ({ type: 'preview-pdf' }),
}

const strategies: PreviewStrategy[] = [htmlStrategy, markdownStrategy, textStrategy, imageStrategy, pdfStrategy]

function normalizeContentType(contentType: string): string {
  return contentType.split(';')[0].trim().toLowerCase()
}

function isAttachment(contentDisposition?: string): boolean {
  if (!contentDisposition) return false
  return contentDisposition.toLowerCase().includes('attachment')
}

export function decidePreview(meta: FileMeta): PreviewDecision {
  if (isAttachment(meta.contentDisposition)) {
    return { type: 'download-only', reason: '服务端要求以附件方式下载该文件。' }
  }

  if (meta.contentLength && meta.contentLength > MAX_PREVIEW_BYTES) {
    return { type: 'download-only', reason: '文件过大，不支持直接预览。' }
  }

  const strategy = strategies.find((item) => item.canHandle(meta))
  if (strategy) {
    return strategy.decide(meta)
  }

  return { type: 'download-only', reason: '当前文件类型不支持预览。' }
}
