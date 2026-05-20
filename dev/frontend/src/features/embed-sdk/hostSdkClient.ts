import {
  type ConnectedObjectHeartbeatPayload,
  type ConnectedObjectToolRegisterPayload,
  type ConnectedObjectToolResultPayload,
  type ConnectedObjectToolUnregisterPayload,
  type ConnectedObjectUnregisterPayload,
  type ConnectedObjectUpsertPayload,
  createEmbedEnvelope,
  type EmbedEnvelope,
  type EmbedEventType,
  type EmbedInitPayload,
  EMBED_CHANNEL,
  EMBED_VERSION,
  isEmbedEnvelope,
  type SendMessagePayload,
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

  async bindSession(): Promise<void> {
    await this.sendCommand('HIGO_BIND_SESSION')
  }

  async sendMessage(payload: SendMessagePayload): Promise<void> {
    await this.sendCommand('HIGO_SEND_MESSAGE', payload, { retryable: false })
  }

  async upsertConnectedObject(payload: ConnectedObjectUpsertPayload): Promise<void> {
    await this.sendCommand('HIGO_CONNECTED_OBJECT_UPSERT', payload)
  }

  async heartbeatConnectedObject(payload: ConnectedObjectHeartbeatPayload): Promise<void> {
    await this.sendCommand('HIGO_CONNECTED_OBJECT_HEARTBEAT', payload)
  }

  async unregisterConnectedObject(payload: ConnectedObjectUnregisterPayload): Promise<void> {
    await this.sendCommand('HIGO_CONNECTED_OBJECT_UNREGISTER', payload)
  }

  async registerConnectedObjectTool(payload: ConnectedObjectToolRegisterPayload): Promise<void> {
    await this.sendCommand('HIGO_CONNECTED_OBJECT_TOOL_REGISTER', payload)
  }

  async unregisterConnectedObjectTool(payload: ConnectedObjectToolUnregisterPayload): Promise<void> {
    await this.sendCommand('HIGO_CONNECTED_OBJECT_TOOL_UNREGISTER', payload)
  }

  async sendConnectedObjectToolResult(payload: ConnectedObjectToolResultPayload): Promise<void> {
    await this.sendCommand('HIGO_CONNECTED_OBJECT_TOOL_RESULT', payload, { retryable: false })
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

    if (msg.type === 'HIGO_FRAME_EMBED_PROBE') {
      if (event.source === this.iframe?.contentWindow) {
        this.iframe?.contentWindow?.postMessage(
          createEmbedEnvelope('HIGO_PARENT_EMBED_ACK', {
            parentOrigin: window.location.origin,
          }),
          this.options.targetOrigin,
        )
      }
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
