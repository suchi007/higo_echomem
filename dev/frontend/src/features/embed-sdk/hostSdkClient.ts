import {
  createEmbedEnvelope,
  type EmbedEnvelope,
  type EmbedEventType,
  type EmbedInitPayload,
  EMBED_CHANNEL,
  EMBED_VERSION,
  isEmbedEnvelope,
  type RegisterToolPayload,
  type SendMessagePayload,
  type SetReadonlyPayload,
  type ToolResultPayload,
  type UnregisterToolPayload,
} from './protocol'

type EventHandler = (payload: unknown) => void

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (reason?: unknown) => void
  timeoutId: number
}

export interface HostSdkClientOptions {
  container: HTMLElement
  iframeSrc: string
  targetOrigin: string
  initPayload: EmbedInitPayload
  timeoutMs?: number
  maxRetry?: number
}

export class HostSdkClient {
  private readonly options: Required<Pick<HostSdkClientOptions, 'timeoutMs' | 'maxRetry'>> & HostSdkClientOptions
  private readonly handlers = new Map<EmbedEventType, Set<EventHandler>>()
  private readonly pending = new Map<string, PendingRequest>()
  private disposed = false
  private requestSeq = 0
  private iframe: HTMLIFrameElement | null = null

  constructor(options: HostSdkClientOptions) {
    this.options = {
      ...options,
      timeoutMs: options.timeoutMs ?? 15000,
      maxRetry: options.maxRetry ?? 1,
    }
  }

  mount(): void {
    if (this.disposed || this.iframe) {
      return
    }

    window.addEventListener('message', this.handleMessage)

    const iframe = document.createElement('iframe')
    iframe.src = this.options.iframeSrc
    iframe.style.width = '100%'
    iframe.style.height = '100%'
    iframe.style.border = '0'
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')

    this.options.container.appendChild(iframe)
    this.iframe = iframe
  }

  async init(): Promise<void> {
    await this.sendCommand('HIGO_EMBED_INIT', this.options.initPayload)
  }

  async upsertSession(): Promise<void> {
    await this.sendCommand('HIGO_SESSION_UPSERT')
  }

  async sendMessage(payload: SendMessagePayload): Promise<void> {
    await this.sendCommand('HIGO_SEND_MESSAGE', payload, { retryable: false })
  }

  async registerTool(payload: RegisterToolPayload): Promise<void> {
    await this.sendCommand('HIGO_REGISTER_TOOL', payload)
  }

  async unregisterTool(payload: UnregisterToolPayload): Promise<void> {
    await this.sendCommand('HIGO_UNREGISTER_TOOL', payload)
  }

  async setReadonly(payload: SetReadonlyPayload): Promise<void> {
    await this.sendCommand('HIGO_SET_READONLY', payload)
  }

  async sendToolResult(payload: ToolResultPayload): Promise<void> {
    await this.sendCommand('HIGO_TOOL_RESULT', payload, { retryable: false })
  }

  on(event: EmbedEventType, handler: EventHandler): () => void {
    const set = this.handlers.get(event) ?? new Set<EventHandler>()
    set.add(handler)
    this.handlers.set(event, set)

    return () => {
      const targetSet = this.handlers.get(event)
      if (!targetSet) {
        return
      }
      targetSet.delete(handler)
      if (targetSet.size === 0) {
        this.handlers.delete(event)
      }
    }
  }

  destroy(): void {
    if (this.disposed) {
      return
    }

    this.disposed = true
    window.removeEventListener('message', this.handleMessage)

    for (const [, pending] of this.pending) {
      clearTimeout(pending.timeoutId)
      pending.reject(new Error('SDK destroyed'))
    }
    this.pending.clear()

    if (this.iframe) {
      this.iframe.remove()
      this.iframe = null
    }
  }

  private readonly handleMessage = (event: MessageEvent<unknown>) => {
    if (this.disposed) {
      return
    }

    if (event.origin !== this.options.targetOrigin) {
      return
    }

    if (!isEmbedEnvelope(event.data)) {
      return
    }

    const msg = event.data
    if (msg.channel !== EMBED_CHANNEL || msg.version !== EMBED_VERSION) {
      return
    }

    if (msg.type === 'HIGO_ACK' && msg.requestId) {
      const pending = this.pending.get(msg.requestId)
      if (!pending) {
        return
      }

      clearTimeout(pending.timeoutId)
      this.pending.delete(msg.requestId)
      pending.resolve(msg.payload)
      return
    }

    if (msg.type === 'HIGO_ERROR' && msg.requestId) {
      const pending = this.pending.get(msg.requestId)
      if (!pending) {
        return
      }

      clearTimeout(pending.timeoutId)
      this.pending.delete(msg.requestId)
      pending.reject(new Error('Embed request failed'))
      return
    }

    this.emit(msg.type as EmbedEventType, msg.payload)
  }

  private emit(event: EmbedEventType, payload: unknown): void {
    const set = this.handlers.get(event)
    if (!set || set.size === 0) {
      return
    }

    for (const handler of set) {
      handler(payload)
    }
  }

  private async sendCommand(
    type: EmbedEnvelope['type'],
    payload?: unknown,
    options: { retryable?: boolean } = {},
  ): Promise<unknown> {
    const retryable = options.retryable ?? true
    const attempts = retryable ? this.options.maxRetry + 1 : 1

    let lastError: unknown
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await this.sendOnce(type, payload)
      } catch (error) {
        lastError = error
        if (attempt === attempts) {
          break
        }
      }
    }

    throw lastError
  }

  private sendOnce(type: EmbedEnvelope['type'], payload?: unknown): Promise<unknown> {
    if (!this.iframe?.contentWindow) {
      return Promise.reject(new Error('Embed iframe is not ready'))
    }

    const requestId = this.nextRequestId()
    const envelope = createEmbedEnvelope(type, payload as Record<string, unknown> | undefined, requestId)

    return new Promise((resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        this.pending.delete(requestId)
        reject(new Error(`Embed request timeout: ${type}`))
      }, this.options.timeoutMs)

      this.pending.set(requestId, { resolve, reject, timeoutId })
      this.iframe?.contentWindow?.postMessage(envelope, this.options.targetOrigin)
    })
  }

  private nextRequestId(): string {
    this.requestSeq += 1
    return `embed-${Date.now()}-${this.requestSeq}`
  }
}
