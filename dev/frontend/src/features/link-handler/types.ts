export type LinkKind = 'ssh-file' | 'mapped-link' | 'external-link' | 'other'

export interface ParsedLink {
  kind: LinkKind
  href: string
  url: URL
}

export interface SSHFileTarget {
  envId: string
  path: string
  originalHref: string
}

export interface FileMeta {
  contentType: string
  contentLength?: number
  contentDisposition?: string
  fileName?: string
}

export type PreviewMode = 'text' | 'markdown' | 'html' | 'web' | 'image' | 'pdf' | 'download-only'

export type PreviewEngine =
  | 'source'
  | 'markdown-render'
  | 'html-iframe'
  | 'web-iframe'
  | 'image'
  | 'pdf'

export type PreviewDecision =
  | { type: 'preview-text' }
  | { type: 'preview-markdown' }
  | { type: 'preview-html' }
  | { type: 'preview-image' }
  | { type: 'preview-pdf' }
  | { type: 'download-only'; reason: string }
