/**
 * HIGO Embed SDK Type Declarations
 *
 * Quick Start (browser + script tag):
 * 1) Include JS in HTML:
 *    <script src="https://www.higo.world/sdk/higo-embed.v1.0.0.min.js"></script>
 * 2) (Optional but recommended) include this declaration for IDE hints:
 *    /// <reference path="./sdk/higo-embed.v1.0.0.min.d.ts" />
 * 3) Create app and bind session:
 *    const app = window.HigoEmbed.create({
 *      container: '#embedContainer',
 *      baseUrl: 'https://www.higo.world',
 *      session: { externalSessionKey: 'demo-key', embedSource: 'my-app' },
 *    })
 *    app.on('pre_ready', () => app.upsertSession())
 *
 * Common APIs:
 * - app.sendMessage(text)
 * - app.registerTool(spec, handler)
 * - app.on('session-bound' | 'message' | 'tool-call' | 'error', cb)
 */
export as namespace HigoEmbed

export type HigoEmbedEvent =
  | 'ready'
  | 'pre_ready'
  | 'auth-required'
  | 'session-bound'
  | 'message'
  | 'tool-call'
  | 'error'

export interface EmbedSessionConfig {
  externalSessionKey: string
  embedSource: string
  title?: string
  metadata?: Record<string, unknown>
}

export interface EmbedUiConfig {
  theme?: 'light' | 'dark' | 'auto'
  locale?: 'zh-CN' | 'en-US'
}

export interface HigoEmbedCreateOptions {
  container: string | HTMLElement
  baseUrl: string
  session: EmbedSessionConfig
  ui?: EmbedUiConfig
  transport?: {
    timeoutMs?: number
    maxRetry?: number
  }
}

export interface SessionBoundPayload {
  sessionId: string
  mode: 'existing' | 'created'
  sessionType: 'embedded'
  readonlyInMain: boolean
}

export interface MessageEventPayload {
  sessionId: string
  message: unknown
  phase: 'create' | 'append' | 'complete'
}

export interface ToolCallPayload {
  sessionId: string
  callId: string
  toolName: string
  args: unknown
}

export interface ErrorPayload {
  code: string
  message: string
  detail?: unknown
}

export interface SessionToolSpec {
  name: string
  description: string
  inputSchema?: Record<string, unknown>
}

export type SessionToolHandler = (args: unknown) => Promise<unknown>

export interface HigoEmbedApp {
  upsertSession(): Promise<void>
  sendMessage(text: string): Promise<void>
  registerTool(spec: SessionToolSpec, handler: SessionToolHandler): Promise<void>
  unregisterTool(name: string): Promise<void>
  setReadonly(readonly: boolean): Promise<void>
  on(event: 'ready' | 'pre_ready' | 'auth-required', cb: (payload: unknown) => void): () => void
  on(event: 'session-bound', cb: (payload: SessionBoundPayload) => void): () => void
  on(event: 'message', cb: (payload: MessageEventPayload) => void): () => void
  on(event: 'tool-call', cb: (payload: ToolCallPayload) => void): () => void
  on(event: 'error', cb: (payload: ErrorPayload) => void): () => void
  on(event: HigoEmbedEvent, cb: (payload: unknown) => void): () => void
  destroy(): void
}

export function create(options: HigoEmbedCreateOptions): HigoEmbedApp

export interface HigoEmbedGlobal {
  create: typeof create
}

declare global {
  interface Window {
    HigoEmbed?: HigoEmbedGlobal
  }
}
