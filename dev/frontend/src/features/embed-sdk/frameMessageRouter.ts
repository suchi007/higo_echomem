import {
  type ConnectedObjectHeartbeatPayload,
  type ConnectedObjectToolRegisterPayload,
  type ConnectedObjectToolResultPayload,
  type ConnectedObjectToolUnregisterPayload,
  type ConnectedObjectUnregisterPayload,
  type ConnectedObjectUpsertPayload,
  type AckPayload,
  createEmbedEnvelope,
  type ConnectedObjectBoundPayload,
  type ConnectedObjectStatusChangedPayload,
  type ConnectedObjectToolCallPayload,
  type EmbedEnvelope,
  type EmbedInitPayload,
  type ErrorPayload,
  isEmbedEnvelope,
  type MessageEventPayload,
  type SendMessagePayload,
  type SessionBoundPayload,
} from './protocol'

interface FrameRouterHandlers {
  onInit: (payload?: EmbedInitPayload) => Promise<void> | void
  onBindSession: () => Promise<SessionBoundPayload>
  onSendMessage: (payload: SendMessagePayload) => Promise<void>
  onConnectedObjectUpsert: (payload: ConnectedObjectUpsertPayload) => Promise<ConnectedObjectBoundPayload>
  onConnectedObjectHeartbeat: (payload: ConnectedObjectHeartbeatPayload) => Promise<ConnectedObjectStatusChangedPayload | void>
  onConnectedObjectUnregister: (payload: ConnectedObjectUnregisterPayload) => Promise<void>
  onConnectedObjectToolRegister: (payload: ConnectedObjectToolRegisterPayload) => Promise<void>
  onConnectedObjectToolUnregister: (payload: ConnectedObjectToolUnregisterPayload) => Promise<void>
  onConnectedObjectToolResult: (payload: ConnectedObjectToolResultPayload) => Promise<void>
  onDestroy?: () => Promise<void> | void
}

interface FrameMessageRouterOptions {
  allowedParentOrigins: string[]
  targetParentOrigin: string
  handlers: FrameRouterHandlers
}

export class FrameMessageRouter {
  private readonly allowedParentOrigins: Set<string>
  private readonly targetParentOrigin: string
  private readonly handlers: FrameRouterHandlers
  private disposed = false

  constructor(options: FrameMessageRouterOptions) {
    this.allowedParentOrigins = new Set(options.allowedParentOrigins)
    this.targetParentOrigin = options.targetParentOrigin
    this.handlers = options.handlers
  }

  start(): void {
    if (this.disposed) {
      return
    }

    window.addEventListener('message', this.handleMessage)
    this.emitReady()
  }

  emitReady(): void {
    this.postToHost(createEmbedEnvelope('HIGO_READY', { frameVersion: '2.0' }))
  }

  dispose(): void {
    if (this.disposed) {
      return
    }

    this.disposed = true
    window.removeEventListener('message', this.handleMessage)
  }

  emitAuthRequired(loginUrl: string): void {
    this.postToHost(createEmbedEnvelope('HIGO_AUTH_REQUIRED', { loginUrl }))
  }

  emitSessionBound(payload: SessionBoundPayload): void {
    this.postToHost(createEmbedEnvelope('HIGO_SESSION_BOUND', payload))
  }

  emitMessageEvent(payload: MessageEventPayload): void {
    this.postToHost(createEmbedEnvelope('HIGO_MESSAGE_EVENT', payload))
  }

  emitConnectedObjectBound(payload: ConnectedObjectBoundPayload): void {
    this.postToHost(createEmbedEnvelope('HIGO_CONNECTED_OBJECT_BOUND', payload))
  }

  emitConnectedObjectStatusChanged(payload: ConnectedObjectStatusChangedPayload): void {
    this.postToHost(createEmbedEnvelope('HIGO_CONNECTED_OBJECT_STATUS_CHANGED', payload))
  }

  emitToolCall(payload: ConnectedObjectToolCallPayload): void {
    this.postToHost(createEmbedEnvelope('HIGO_CONNECTED_OBJECT_TOOL_CALL', payload))
  }

  emitError(code: string, message: string, detail?: unknown, requestId?: string): void {
    const payload: ErrorPayload = { code, message, ...(detail !== undefined ? { detail } : {}) }
    this.postToHost(createEmbedEnvelope('HIGO_ERROR', payload, requestId))
  }

  private readonly handleMessage = async (event: MessageEvent<unknown>) => {
    if (this.disposed) {
      return
    }

    if (event.source !== window.parent) {
      return
    }

    if (!this.allowedParentOrigins.has('*') && !this.allowedParentOrigins.has(event.origin)) {
      return
    }

    if (!isEmbedEnvelope(event.data)) {
      return
    }

    const msg = event.data

    try {
      await this.dispatchCommand(msg)
    } catch (error) {
      this.emitError('EMBED_COMMAND_FAILED', 'Failed to process embed command', error, msg.requestId)
      this.sendAck(false, msg.requestId, 'command failed')
    }
  }

  private async dispatchCommand(msg: EmbedEnvelope): Promise<void> {
    switch (msg.type) {
      case 'HIGO_EMBED_INIT': {
        const payload = msg.payload as EmbedInitPayload | undefined
        await this.handlers.onInit(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_BIND_SESSION': {
        const session = await this.handlers.onBindSession()
        this.emitSessionBound(session)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_SEND_MESSAGE': {
        const payload = msg.payload as SendMessagePayload | undefined
        if (!payload?.text) {
          this.sendAck(false, msg.requestId, 'invalid send message payload')
          return
        }
        await this.handlers.onSendMessage(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_CONNECTED_OBJECT_UPSERT': {
        const payload = msg.payload as ConnectedObjectUpsertPayload | undefined
        if (!payload?.objectType || !payload.objectIdempotencyKey) {
          this.sendAck(false, msg.requestId, 'invalid connected object upsert payload')
          return
        }
        const bound = await this.handlers.onConnectedObjectUpsert(payload)
        this.emitConnectedObjectBound(bound)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_CONNECTED_OBJECT_HEARTBEAT': {
        const payload = msg.payload as ConnectedObjectHeartbeatPayload | undefined
        if (!payload?.objectRef?.objectType || !payload.objectRef.objectIdempotencyKey) {
          this.sendAck(false, msg.requestId, 'invalid connected object heartbeat payload')
          return
        }
        const status = await this.handlers.onConnectedObjectHeartbeat(payload)
        if (status) {
          this.emitConnectedObjectStatusChanged(status)
        }
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_CONNECTED_OBJECT_UNREGISTER': {
        const payload = msg.payload as ConnectedObjectUnregisterPayload | undefined
        if (!payload?.objectRef?.objectType || !payload.objectRef.objectIdempotencyKey) {
          this.sendAck(false, msg.requestId, 'invalid connected object unregister payload')
          return
        }
        await this.handlers.onConnectedObjectUnregister(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_CONNECTED_OBJECT_TOOL_REGISTER': {
        const payload = msg.payload as ConnectedObjectToolRegisterPayload | undefined
        if (!payload?.objectRef?.objectType || !payload.objectRef.objectIdempotencyKey || !payload.tool?.name) {
          this.sendAck(false, msg.requestId, 'invalid connected object tool register payload')
          return
        }
        await this.handlers.onConnectedObjectToolRegister(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_CONNECTED_OBJECT_TOOL_UNREGISTER': {
        const payload = msg.payload as ConnectedObjectToolUnregisterPayload | undefined
        if (!payload?.objectRef?.objectType || !payload.objectRef.objectIdempotencyKey || !payload.toolName) {
          this.sendAck(false, msg.requestId, 'invalid connected object tool unregister payload')
          return
        }
        await this.handlers.onConnectedObjectToolUnregister(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_CONNECTED_OBJECT_TOOL_RESULT': {
        const payload = msg.payload as ConnectedObjectToolResultPayload | undefined
        if (!payload?.objectRef?.objectType || !payload.objectRef.objectIdempotencyKey || !payload.callId || typeof payload.ok !== 'boolean') {
          this.sendAck(false, msg.requestId, 'invalid connected object tool result payload')
          return
        }
        await this.handlers.onConnectedObjectToolResult(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_DESTROY': {
        if (this.handlers.onDestroy) {
          await this.handlers.onDestroy()
        }
        this.sendAck(true, msg.requestId)
        this.dispose()
        return
      }
      default: {
        this.sendAck(false, msg.requestId, `unsupported command: ${msg.type}`)
      }
    }
  }

  private sendAck(ok: boolean, requestId?: string, detail?: string): void {
    if (!requestId) {
      return
    }

    const payload: AckPayload = { ok, ...(detail ? { detail } : {}) }
    this.postToHost(createEmbedEnvelope('HIGO_ACK', payload, requestId))
  }

  private postToHost(message: EmbedEnvelope<unknown>): void {
    window.parent.postMessage(message, this.targetParentOrigin)
  }
}
