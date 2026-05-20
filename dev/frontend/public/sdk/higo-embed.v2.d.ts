/**
 * HIGO Embed SDK v2 Type Declarations
 *
 * Quick Start:
 * <script src="https://www.higo.world/sdk/higo-embed.v2.min.js"></script>
 *
 * Example:
 *   const app = HigoEmbed.create({
 *     container: '#embed',
 *     baseUrl: 'https://www.higo.world',
 *     connectionId: 'your-connection-id',
 *   });
 *
 *   app.on('ready', () => {
 *     app.upsertConnectedObject({
 *       objectType: 'doc',
 *       objectIdempotencyKey: 'your-doc-id',
 *       displayName: '文档A'
 *     });
 *     app.registerConnectedObjectTool({
 *       objectRef: { objectType: 'doc', objectIdempotencyKey: 'your-doc-id' },
 *       tool: {
 *         name: 'summarize',
 *         description: '对文档内容进行摘要',
 *         inputSchema: { text: { type: 'string', description: '要摘要的内容' } }
 *       }
 *     });
 *   });
 *
 *   // 工具调用实现示例：
 *   app.on('connected-object-tool-call', (payload) => {
 *     if (payload.toolName === 'summarize') {
 *       // 这里实现摘要逻辑，假设直接返回原文长度
 *       app.reportConnectedObjectToolResult({
 *         objectRef: payload.objectRef,
 *         callId: payload.callId,
 *         ok: true,
 *         result: { summary: `摘要长度: ${(payload.args && payload.args.text ? payload.args.text.length : 0)}` }
 *       });
 *     }
 *   });
 */
export as namespace HigoEmbed

export type HigoEmbedEvent =
  | 'ready'
  | 'auth-required'
  | 'message'
  | 'connected-object-bound'
  | 'connected-object-status-changed'
  | 'connected-object-tool-call'
  | 'error'

export interface HigoConnectedObjectRef {
  objectType: string
  objectIdempotencyKey: string
}

export interface HigoEmbedCreateOptions {
  container: string | HTMLElement
  baseUrl: string
  /** default: /home */
  pagePath?: string
  connectionId?: string
  ui?: {
    theme?: 'light' | 'dark' | 'auto'
    locale?: 'zh-CN' | 'en-US'
  }
  transport?: {
    timeoutMs?: number
    maxRetry?: number
  }
}


export interface HigoConnectedObjectBoundPayload {
  id: string
  objectType: string
  objectIdempotencyKey: string
  mode: 'created' | 'existing'
}

export interface HigoConnectedObjectToolCallPayload {
  objectRef: HigoConnectedObjectRef
  callId: string
  toolName: string
  args: unknown
}

export interface HigoErrorPayload {
  code: string
  message: string
  detail?: unknown
}

export interface HigoEmbedApp {
  sendMessage(text: string): Promise<void>
  setCurrentConnectedObject(objectRef: HigoConnectedObjectRef | null): void

  upsertConnectedObject(payload: {
    objectType: string
    objectIdempotencyKey: string
    displayName?: string
    operationSummary?: string
    metadata?: Record<string, unknown>
  }): Promise<void>

  heartbeatConnectedObject(payload: {
    objectRef: HigoConnectedObjectRef
    ts?: number
  }): Promise<void>

  unregisterConnectedObject(payload: {
    objectRef: HigoConnectedObjectRef
  }): Promise<void>

  registerConnectedObjectTool(payload: {
    objectRef: HigoConnectedObjectRef
    tool: {
      name: string
      description: string
      inputSchema?: Record<string, unknown>
    }
  }): Promise<void>

  unregisterConnectedObjectTool(payload: {
    objectRef: HigoConnectedObjectRef
    toolName: string
  }): Promise<void>

  reportConnectedObjectToolResult(payload: {
    objectRef: HigoConnectedObjectRef
    callId: string
    ok: boolean
    result?: unknown
    errorMessage?: string
  }): Promise<void>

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
