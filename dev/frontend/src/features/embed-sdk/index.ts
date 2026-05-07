import { HostSdkClient } from './hostSdkClient'
import type {
  EmbedInitPayload,
  MessageEventPayload,
  RegisterToolPayload,
  SessionBoundPayload,
  SetReadonlyPayload,
  ToolCallPayload,
  ToolResultPayload,
} from './protocol'

export interface HigoEmbedCreateOptions extends EmbedInitPayload {
  container: string | HTMLElement
  baseUrl: string
  transport?: {
    timeoutMs?: number
    maxRetry?: number
  }
}

export type HigoEmbedEvent = 'ready' | 'auth-required' | 'session-bound' | 'message' | 'tool-call' | 'error'
export type SessionToolHandler = (args: unknown) => Promise<unknown>

export interface HigoEmbedApp {
  upsertSession(): Promise<void>
  sendMessage(text: string): Promise<void>
  registerTool(spec: RegisterToolPayload['tool'], handler: SessionToolHandler): Promise<void>
  unregisterTool(name: string): Promise<void>
  setReadonly(readonly: boolean): Promise<void>
  on(event: HigoEmbedEvent, cb: (payload: unknown) => void): () => void
  destroy(): void
}

function normalizeParentOrigin(rawOrigin: string): string {
  if (!rawOrigin || rawOrigin === 'null') {
    return 'null'
  }

  if (rawOrigin.startsWith('file:') || rawOrigin.startsWith('content:')) {
    return 'null'
  }

  try {
    const origin = new URL(rawOrigin).origin
    if (origin === 'null') {
      return 'null'
    }

    const protocol = new URL(rawOrigin).protocol
    if (protocol !== 'http:' && protocol !== 'https:') {
      return 'null'
    }

    return origin
  } catch {
    return 'null'
  }
}

class HigoEmbedRuntime implements HigoEmbedApp {
  private readonly client: HostSdkClient
  private readonly eventHandlers = new Map<HigoEmbedEvent, Set<(payload: unknown) => void>>()
  private readonly toolHandlers = new Map<string, SessionToolHandler>()
  private sessionId: string | null = null

  constructor(options: HigoEmbedCreateOptions) {
    const container = typeof options.container === 'string'
      ? document.querySelector<HTMLElement>(options.container)
      : options.container

    if (!container) {
      throw new Error('Embed container was not found')
    }

    const targetOrigin = new URL(options.baseUrl).origin
    const parentOrigin = normalizeParentOrigin(window.location.origin)
    const iframeParams = new URLSearchParams({
      externalSessionKey: options.session.externalSessionKey,
      embedSource: options.session.embedSource,
      parentOrigin,
    })
    this.client = new HostSdkClient({
      container,
      iframeSrc: `${targetOrigin}/home/session?${iframeParams.toString()}`,
      targetOrigin,
      initPayload: {
        session: options.session,
        ...(options.ui ? { ui: options.ui } : {}),
      },
      ...(options.transport ?? {}),
    })

    this.client.on('HIGO_EMBED_READY', async (payload) => {
      try {
        await this.client.init()
        this.emit('ready', payload)
      } catch (error) {
        this.emit('error', {
          code: 'EMBED_INIT_FAILED',
          message: error instanceof Error ? error.message : 'Embed init failed',
        })
      }
    })
    this.client.on('HIGO_AUTH_REQUIRED', (payload) => this.emit('auth-required', payload))
    this.client.on('HIGO_SESSION_BOUND', (payload) => {
      const bound = payload as SessionBoundPayload
      this.sessionId = bound.sessionId
      this.emit('session-bound', bound)
    })
    this.client.on('HIGO_MESSAGE_EVENT', (payload) => this.emit('message', payload as MessageEventPayload))
    this.client.on('HIGO_ERROR', (payload) => this.emit('error', payload))
    this.client.on('HIGO_TOOL_CALL', async (payload) => {
      const toolCall = payload as ToolCallPayload
      this.emit('tool-call', toolCall)
      const handler = this.toolHandlers.get(toolCall.toolName)
      if (!handler) {
        this.emit('error', {
          code: 'EMBED_TOOL_HANDLER_MISSING',
          message: `No registered handler for tool: ${toolCall.toolName}`,
          detail: {
            toolName: toolCall.toolName,
            callId: toolCall.callId,
          },
        })
        return
      }

      const resultPayload: ToolResultPayload = {
        sessionId: toolCall.sessionId,
        callId: toolCall.callId,
        ok: false,
      }

      try {
        const result = await handler(toolCall.args)
        resultPayload.ok = true
        resultPayload.result = result
      } catch (error) {
        resultPayload.error = {
          message: error instanceof Error ? error.message : 'Tool handler execution failed',
        }
      }

      await this.client.sendToolResult(resultPayload)
    })

    this.client.mount()
  }

  async upsertSession(): Promise<void> {
    await this.client.upsertSession()
  }

  async sendMessage(text: string): Promise<void> {
    if (!this.sessionId) {
      throw new Error('Embed session is not bound yet')
    }

    await this.client.sendMessage({ sessionId: this.sessionId, text })
  }

  async registerTool(spec: RegisterToolPayload['tool'], handler: SessionToolHandler): Promise<void> {
    if (!this.sessionId) {
      throw new Error('Embed session is not bound yet')
    }

    this.toolHandlers.set(spec.name, handler)
    await this.client.registerTool({ sessionId: this.sessionId, tool: spec })
  }

  async unregisterTool(name: string): Promise<void> {
    if (!this.sessionId) {
      throw new Error('Embed session is not bound yet')
    }

    this.toolHandlers.delete(name)
    await this.client.unregisterTool({ sessionId: this.sessionId, toolName: name })
  }

  async setReadonly(readonly: boolean): Promise<void> {
    if (!this.sessionId) {
      throw new Error('Embed session is not bound yet')
    }

    const payload: SetReadonlyPayload = { sessionId: this.sessionId, readonly }
    await this.client.setReadonly(payload)
  }

  on(event: HigoEmbedEvent, cb: (payload: unknown) => void): () => void {
    const handlers = this.eventHandlers.get(event) ?? new Set<(payload: unknown) => void>()
    handlers.add(cb)
    this.eventHandlers.set(event, handlers)

    return () => {
      const existing = this.eventHandlers.get(event)
      if (!existing) {
        return
      }
      existing.delete(cb)
      if (existing.size === 0) {
        this.eventHandlers.delete(event)
      }
    }
  }

  destroy(): void {
    this.toolHandlers.clear()
    this.eventHandlers.clear()
    this.client.destroy()
  }

  private emit(event: HigoEmbedEvent, payload: unknown): void {
    const handlers = this.eventHandlers.get(event)
    if (!handlers) {
      return
    }

    for (const handler of handlers) {
      handler(payload)
    }
  }
}

export function create(options: HigoEmbedCreateOptions): HigoEmbedApp {
  return new HigoEmbedRuntime(options)
}

declare global {
  interface Window {
    HigoEmbed?: {
      create: typeof create
    }
  }
}

if (typeof window !== 'undefined') {
  window.HigoEmbed = {
    create,
  }
}
