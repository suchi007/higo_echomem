import { HostSdkClient } from './hostSdkClient'
import type {
  ConnectedObjectHeartbeatPayload,
  ConnectedObjectRef,
  ConnectedObjectToolCallPayload,
  ConnectedObjectToolRegisterPayload,
  ConnectedObjectToolSpec,
  ConnectedObjectToolResultPayload,
  ConnectedObjectToolUnregisterPayload,
  ConnectedObjectUnregisterPayload,
  ConnectedObjectUpsertPayload,
  EmbedInitPayload,
  ErrorPayload,
  MessageEventPayload,
} from './protocol'

const OBJECT_HEARTBEAT_INTERVAL_MS = 25_000
const RECOVERY_RETRY_DELAY_MS = 1_500

interface DesiredConnectedObjectEntry {
  upsertPayload: ConnectedObjectUpsertPayload
  tools: Map<string, ConnectedObjectToolSpec>
}

function objectRefKey(objectRef: ConnectedObjectRef): string {
  return `${objectRef.objectType}::${objectRef.objectIdempotencyKey}`
}

export interface HigoEmbedCreateOptions {
  container: string | HTMLElement
  baseUrl: string
  pagePath?: string
  connectionId?: string
  ui?: EmbedInitPayload['ui']
  transport?: {
    timeoutMs?: number
    maxRetry?: number
  }
}

export type HigoEmbedEvent =
  | 'ready'
  | 'auth-required'
  | 'message'
  | 'connected-object-bound'
  | 'connected-object-status-changed'
  | 'connected-object-tool-call'
  | 'error'

export interface HigoEmbedApp {
  sendMessage(text: string): Promise<void>
  setCurrentConnectedObject(objectRef: ConnectedObjectRef | null): void
  upsertConnectedObject(payload: ConnectedObjectUpsertPayload): Promise<void>
  heartbeatConnectedObject(payload: ConnectedObjectHeartbeatPayload): Promise<void>
  unregisterConnectedObject(payload: ConnectedObjectUnregisterPayload): Promise<void>
  registerConnectedObjectTool(payload: ConnectedObjectToolRegisterPayload): Promise<void>
  unregisterConnectedObjectTool(payload: ConnectedObjectToolUnregisterPayload): Promise<void>
  reportConnectedObjectToolResult(payload: ConnectedObjectToolResultPayload): Promise<void>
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
  private readonly desiredObjects = new Map<string, DesiredConnectedObjectEntry>()
  private readonly heartbeatTimers = new Map<string, number>()
  // sessionId 已废弃，彻底移除
  private activeObjectRef: ConnectedObjectRef | null = null
  private currentMessageObjectRef: ConnectedObjectRef | null = null
  private frameReady = false
  private authRequired = false
  private reconcileInFlight: Promise<void> | null = null
  private reconcileScheduled = false
  private reconcileRetryTimer: number | null = null

  constructor(options: HigoEmbedCreateOptions) {
    const container = typeof options.container === 'string'
      ? document.querySelector<HTMLElement>(options.container)
      : options.container

    if (!container) {
      throw new Error('Embed container was not found')
    }

    const targetOrigin = new URL(options.baseUrl).origin
    const parentOrigin = normalizeParentOrigin(window.location.origin)
    const iframeParams = new URLSearchParams()
    iframeParams.set('embed', '1')
    iframeParams.set('parentOrigin', parentOrigin)
    const pagePath = options.pagePath || '/home'
    const pagePathWithQuery = pagePath.includes('?') ? `${pagePath}&${iframeParams.toString()}` : `${pagePath}?${iframeParams.toString()}`

    this.client = new HostSdkClient({
      container,
      iframeSrc: `${targetOrigin}${pagePathWithQuery}`,
      targetOrigin,
      initPayload: {
        ...(options.connectionId ? { connection: { connectionId: options.connectionId } } : {}),
        ...(options.ui ? { ui: options.ui } : {}),
      },
      ...(options.transport ?? {}),
    })

    this.client.on('HIGO_READY', async (payload) => {
      this.frameReady = true
      this.authRequired = false

      try {
        await this.client.init()
        this.emit('ready', payload)
        this.scheduleReconcile()
      } catch (error) {
        this.frameReady = false
        this.emit('error', {
          code: 'EMBED_INIT_FAILED',
          message: error instanceof Error ? error.message : 'Embed init failed',
        })
      }
    })

    this.client.on('HIGO_AUTH_REQUIRED', (payload) => {
      this.authRequired = true
      this.frameReady = false
      this.emit('auth-required', payload)
    })

    // 已彻底移除 session 相关事件监听

    this.client.on('HIGO_CONNECTED_OBJECT_BOUND', (payload) => {
      const detail = payload as { objectType?: string; objectIdempotencyKey?: string }
      if (detail.objectType && detail.objectIdempotencyKey) {
        this.activeObjectRef = {
          objectType: detail.objectType,
          objectIdempotencyKey: detail.objectIdempotencyKey,
        }
      }
      this.emit('connected-object-bound', payload)
    })

    this.client.on('HIGO_CONNECTED_OBJECT_STATUS_CHANGED', (payload) => {
      this.emit('connected-object-status-changed', payload)
    })

    this.client.on('HIGO_MESSAGE_EVENT', (payload) => this.emit('message', payload as MessageEventPayload))
    this.client.on('HIGO_CONNECTED_OBJECT_TOOL_CALL', (payload) => {
      this.emit('connected-object-tool-call', payload as ConnectedObjectToolCallPayload)
    })
    this.client.on('HIGO_ERROR', (payload) => this.emit('error', payload as ErrorPayload))

    this.client.mount()
  }



  async sendMessage(text: string): Promise<void> {
    await this.ensureFrameChannelReady()
    const currentObjectRef = this.currentMessageObjectRef || this.activeObjectRef || undefined
    await this.client.sendMessage({
      text,
      ...(currentObjectRef ? { currentObjectRef } : {}),
    })
  }

  setCurrentConnectedObject(objectRef: ConnectedObjectRef | null): void {
    this.currentMessageObjectRef = objectRef
  }

  async upsertConnectedObject(payload: ConnectedObjectUpsertPayload): Promise<void> {
    const objectRef = {
      objectType: payload.objectType,
      objectIdempotencyKey: payload.objectIdempotencyKey,
    }

    this.activeObjectRef = objectRef
    this.rememberDesiredObject(payload)
    this.ensureHeartbeatTimer(objectRef)
    this.scheduleReconcile()
  }

  async heartbeatConnectedObject(payload: ConnectedObjectHeartbeatPayload): Promise<void> {
    const objectRef = payload.objectRef
    this.rememberDesiredObject({
      objectType: objectRef.objectType,
      objectIdempotencyKey: objectRef.objectIdempotencyKey,
    })
    this.ensureHeartbeatTimer(objectRef)
    void this.performHeartbeat(objectRef, payload.ts).catch(() => undefined)
  }

  async unregisterConnectedObject(payload: ConnectedObjectUnregisterPayload): Promise<void> {
    this.desiredObjects.delete(objectRefKey(payload.objectRef))
    this.clearHeartbeatTimer(payload.objectRef)

    if (
      this.activeObjectRef
      && this.activeObjectRef.objectType === payload.objectRef.objectType
      && this.activeObjectRef.objectIdempotencyKey === payload.objectRef.objectIdempotencyKey
    ) {
      this.activeObjectRef = null
    }

    if (
      this.currentMessageObjectRef
      && this.currentMessageObjectRef.objectType === payload.objectRef.objectType
      && this.currentMessageObjectRef.objectIdempotencyKey === payload.objectRef.objectIdempotencyKey
    ) {
      this.currentMessageObjectRef = null
    }

    if (this.canUseFrameChannel()) {
      void this.client.unregisterConnectedObject(payload).catch((error) => {
        this.emit('error', {
          code: 'CONNECTED_OBJECT_UNREGISTER_FAILED',
          message: error instanceof Error ? error.message : 'Connected object unregister failed',
        })
      })
    }
  }

  async registerConnectedObjectTool(payload: ConnectedObjectToolRegisterPayload): Promise<void> {
    const entry = this.rememberDesiredObject({
      objectType: payload.objectRef.objectType,
      objectIdempotencyKey: payload.objectRef.objectIdempotencyKey,
    })

    entry.tools.set(payload.tool.name, payload.tool)
    this.activeObjectRef = payload.objectRef
    this.ensureHeartbeatTimer(payload.objectRef)
    this.scheduleReconcile()
  }

  async unregisterConnectedObjectTool(payload: ConnectedObjectToolUnregisterPayload): Promise<void> {
    const entry = this.desiredObjects.get(objectRefKey(payload.objectRef))
    entry?.tools.delete(payload.toolName)

    if (this.canUseFrameChannel()) {
      void this.client.unregisterConnectedObjectTool(payload).catch((error) => {
        this.emit('error', {
          code: 'CONNECTED_OBJECT_TOOL_UNREGISTER_FAILED',
          message: error instanceof Error ? error.message : 'Connected object tool unregister failed',
        })
      })
    }
  }

  async reportConnectedObjectToolResult(payload: ConnectedObjectToolResultPayload): Promise<void> {
    const objectRef = payload.objectRef || this.activeObjectRef
    if (!objectRef) {
      throw new Error('No connected object context is available for tool result')
    }

    if (!this.canUseFrameChannel()) {
      throw new Error('Embed connected object channel is not ready')
    }

    await this.client.sendConnectedObjectToolResult({
      ...payload,
      objectRef,
    })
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
    this.eventHandlers.clear()
    this.clearAllHeartbeatTimers()
    if (this.reconcileRetryTimer !== null) {
      window.clearTimeout(this.reconcileRetryTimer)
      this.reconcileRetryTimer = null
    }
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

  private canUseFrameChannel(): boolean {
    return this.frameReady && !this.authRequired
  }

  private rememberDesiredObject(payload: ConnectedObjectUpsertPayload): DesiredConnectedObjectEntry {
    const objectRef = {
      objectType: payload.objectType,
      objectIdempotencyKey: payload.objectIdempotencyKey,
    }
    const key = objectRefKey(objectRef)
    const existing = this.desiredObjects.get(key)

    if (existing) {
      existing.upsertPayload = {
        ...existing.upsertPayload,
        ...payload,
      }
      return existing
    }

    const created: DesiredConnectedObjectEntry = {
      upsertPayload: {
        objectType: payload.objectType,
        objectIdempotencyKey: payload.objectIdempotencyKey,
        ...(payload.displayName !== undefined ? { displayName: payload.displayName } : {}),
        ...(payload.operationSummary !== undefined ? { operationSummary: payload.operationSummary } : {}),
        ...(payload.metadata !== undefined ? { metadata: payload.metadata } : {}),
      },
      tools: new Map(),
    }
    this.desiredObjects.set(key, created)
    return created
  }

  private ensureHeartbeatTimer(objectRef: ConnectedObjectRef): void {
    const key = objectRefKey(objectRef)
    if (this.heartbeatTimers.has(key)) {
      return
    }

    const timer = window.setInterval(() => {
      void this.performHeartbeat(objectRef).catch(() => undefined)
    }, OBJECT_HEARTBEAT_INTERVAL_MS)
    this.heartbeatTimers.set(key, timer)
  }

  private clearHeartbeatTimer(objectRef: ConnectedObjectRef): void {
    const key = objectRefKey(objectRef)
    const timer = this.heartbeatTimers.get(key)
    if (timer === undefined) {
      return
    }

    window.clearInterval(timer)
    this.heartbeatTimers.delete(key)
  }

  private clearAllHeartbeatTimers(): void {
    for (const timer of this.heartbeatTimers.values()) {
      window.clearInterval(timer)
    }
    this.heartbeatTimers.clear()
  }

  private async performHeartbeat(objectRef: ConnectedObjectRef, ts?: number): Promise<void> {
    if (!this.canUseFrameChannel()) {
      return
    }

    try {
      await this.client.heartbeatConnectedObject({
        objectRef,
        ...(ts !== undefined ? { ts } : { ts: Date.now() }),
      })
    } catch {
      this.scheduleReconcile(RECOVERY_RETRY_DELAY_MS)
    }
  }

  private scheduleReconcile(delayMs: number = 0): void {
    if (delayMs > 0) {
      if (this.reconcileRetryTimer !== null) {
        return
      }

      this.reconcileRetryTimer = window.setTimeout(() => {
        this.reconcileRetryTimer = null
        this.scheduleReconcile()
      }, delayMs)
      return
    }

    if (this.reconcileScheduled) {
      return
    }

    this.reconcileScheduled = true
    queueMicrotask(() => {
      this.reconcileScheduled = false
      void this.reconcileDesiredState()
    })
  }

  private async reconcileDesiredState(): Promise<void> {
    if (this.reconcileInFlight) {
      return this.reconcileInFlight
    }

    this.reconcileInFlight = this.doReconcile().finally(() => {
      this.reconcileInFlight = null
    })

    return this.reconcileInFlight
  }

  private async doReconcile(): Promise<void> {
    if (!this.canUseFrameChannel() || this.desiredObjects.size === 0) {
      return
    }

    let shouldRetry = false

    for (const entry of this.desiredObjects.values()) {
      const objectRef = {
        objectType: entry.upsertPayload.objectType,
        objectIdempotencyKey: entry.upsertPayload.objectIdempotencyKey,
      }

      try {
        await this.client.upsertConnectedObject(entry.upsertPayload)
        this.activeObjectRef = objectRef

        for (const tool of entry.tools.values()) {
          await this.client.registerConnectedObjectTool({
            objectRef,
            tool,
          })
        }
      } catch (error) {
        shouldRetry = true
        this.emit('error', {
          code: 'CONNECTED_OBJECT_RECOVERY_FAILED',
          message: error instanceof Error ? error.message : 'Connected object recovery failed',
          detail: {
            objectType: objectRef.objectType,
            objectIdempotencyKey: objectRef.objectIdempotencyKey,
          },
        })
      }
    }

    if (shouldRetry) {
      this.scheduleReconcile(RECOVERY_RETRY_DELAY_MS)
    }
  }

  private async ensureFrameChannelReady(): Promise<void> {
    if (this.authRequired) {
      throw new Error('Embed authentication required')
    }

    if (!this.frameReady) {
      throw new Error('Embed iframe is not ready')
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
