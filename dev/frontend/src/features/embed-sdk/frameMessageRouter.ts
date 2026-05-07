import {
  type AckPayload,
  createEmbedEnvelope,
  type EmbedEnvelope,
  type EmbedInitPayload,
  type ErrorPayload,
  isEmbedEnvelope,
  type MessageEventPayload,
  type RegisterToolPayload,
  type SendMessagePayload,
  type SessionBoundPayload,
  type SetReadonlyPayload,
  type ToolCallPayload,
  type ToolResultPayload,
  type UnregisterToolPayload,
} from './protocol'

interface FrameRouterHandlers {
  onInit: (payload: EmbedInitPayload) => Promise<void> | void
  onUpsertSession: () => Promise<SessionBoundPayload>
  onSendMessage: (payload: SendMessagePayload) => Promise<void>
  onRegisterTool: (payload: RegisterToolPayload) => Promise<void>
  onUnregisterTool: (payload: UnregisterToolPayload) => Promise<void>
  onToolResult: (payload: ToolResultPayload) => Promise<void>
  onSetReadonly: (payload: SetReadonlyPayload) => Promise<void>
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
    this.postToHost(createEmbedEnvelope('HIGO_EMBED_READY', { frameVersion: '1.0' }))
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

  emitToolCall(payload: ToolCallPayload): void {
    this.postToHost(createEmbedEnvelope('HIGO_TOOL_CALL', payload))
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

    if (!this.allowedParentOrigins.has(event.origin)) {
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
        if (!payload || !payload.session?.externalSessionKey || !payload.session?.embedSource) {
          this.sendAck(false, msg.requestId, 'invalid init payload')
          return
        }
        await this.handlers.onInit(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_SESSION_UPSERT': {
        const session = await this.handlers.onUpsertSession()
        this.emitSessionBound(session)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_SEND_MESSAGE': {
        const payload = msg.payload as SendMessagePayload | undefined
        if (!payload?.sessionId || !payload.text) {
          this.sendAck(false, msg.requestId, 'invalid send message payload')
          return
        }
        await this.handlers.onSendMessage(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_REGISTER_TOOL': {
        const payload = msg.payload as RegisterToolPayload | undefined
        if (!payload?.sessionId || !payload.tool?.name) {
          this.sendAck(false, msg.requestId, 'invalid register tool payload')
          return
        }
        await this.handlers.onRegisterTool(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_UNREGISTER_TOOL': {
        const payload = msg.payload as UnregisterToolPayload | undefined
        if (!payload?.sessionId || !payload.toolName) {
          this.sendAck(false, msg.requestId, 'invalid unregister tool payload')
          return
        }
        await this.handlers.onUnregisterTool(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_SET_READONLY': {
        const payload = msg.payload as SetReadonlyPayload | undefined
        if (!payload?.sessionId || typeof payload.readonly !== 'boolean') {
          this.sendAck(false, msg.requestId, 'invalid readonly payload')
          return
        }
        await this.handlers.onSetReadonly(payload)
        this.sendAck(true, msg.requestId)
        return
      }
      case 'HIGO_TOOL_RESULT': {
        const payload = msg.payload as ToolResultPayload | undefined
        if (!payload?.sessionId || !payload.callId || typeof payload.ok !== 'boolean') {
          this.sendAck(false, msg.requestId, 'invalid tool result payload')
          return
        }
        await this.handlers.onToolResult(payload)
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
