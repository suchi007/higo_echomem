export const EMBED_CHANNEL = 'higo-embed' as const
export const EMBED_VERSION = '2.0' as const

export type EmbedCommandType =
  | 'HIGO_FRAME_EMBED_PROBE'
  | 'HIGO_EMBED_INIT'
  | 'HIGO_BIND_SESSION'
  | 'HIGO_SEND_MESSAGE'
  | 'HIGO_CONNECTED_OBJECT_UPSERT'
  | 'HIGO_CONNECTED_OBJECT_HEARTBEAT'
  | 'HIGO_CONNECTED_OBJECT_UNREGISTER'
  | 'HIGO_CONNECTED_OBJECT_TOOL_REGISTER'
  | 'HIGO_CONNECTED_OBJECT_TOOL_UNREGISTER'
  | 'HIGO_CONNECTED_OBJECT_TOOL_RESULT'
  | 'HIGO_DESTROY'

export type EmbedEventType =
  | 'HIGO_PARENT_EMBED_ACK'
  | 'HIGO_READY'
  | 'HIGO_AUTH_REQUIRED'
  | 'HIGO_SESSION_BOUND'
  | 'HIGO_CONNECTED_OBJECT_BOUND'
  | 'HIGO_CONNECTED_OBJECT_STATUS_CHANGED'
  | 'HIGO_CONNECTED_OBJECT_TOOL_CALL'
  | 'HIGO_MESSAGE_EVENT'
  | 'HIGO_ACK'
  | 'HIGO_ERROR'

export type EmbedMessageType = EmbedCommandType | EmbedEventType

export interface EmbedEnvelope<TPayload = unknown> {
  channel: typeof EMBED_CHANNEL
  version: typeof EMBED_VERSION
  type: EmbedMessageType
  requestId?: string
  timestamp: number
  payload?: TPayload
}

export interface EmbedSessionConfig {
  sessionId?: string
  title?: string
  metadata?: Record<string, unknown>
}

export interface EmbedUiConfig {
  theme?: 'light' | 'dark' | 'auto'
  locale?: 'zh-CN' | 'en-US'
}

export interface EmbedConnectionConfig {
  connectionId?: string
}

export interface EmbedInitPayload {
  session?: EmbedSessionConfig
  ui?: EmbedUiConfig
  connection?: EmbedConnectionConfig
  auth?: {
    token?: string
  }
}

export interface SessionBoundPayload {
  sessionId: string
  mode: 'existing' | 'created'
}

export interface SendMessagePayload {
  sessionId?: string
  text: string
  currentObjectRef?: ConnectedObjectRef
}

export interface ConnectedObjectRef {
  objectType: string
  objectIdempotencyKey: string
}

export interface ConnectedObjectUpsertPayload {
  objectType: string
  objectIdempotencyKey: string
  displayName?: string
  operationSummary?: string
  metadata?: Record<string, unknown>
}

export interface ConnectedObjectHeartbeatPayload {
  objectRef: ConnectedObjectRef
  ts?: number
}

export interface ConnectedObjectUnregisterPayload {
  objectRef: ConnectedObjectRef
}

export interface ConnectedObjectToolSpec {
  name: string
  description: string
  inputSchema?: Record<string, unknown>
}

export interface ConnectedObjectToolRegisterPayload {
  objectRef: ConnectedObjectRef
  tool: ConnectedObjectToolSpec
}

export interface ConnectedObjectToolUnregisterPayload {
  objectRef: ConnectedObjectRef
  toolName: string
}

export interface AckPayload {
  ok: boolean
  detail?: string
}

export interface ErrorPayload {
  code: string
  message: string
  detail?: unknown
}

export interface MessageEventPayload {
  sessionId: string
  message: unknown
  phase: 'create' | 'append' | 'complete'
}

export interface ConnectedObjectBoundPayload {
  id: string
  objectType: string
  objectIdempotencyKey: string
  mode: 'created' | 'existing'
}

export interface ConnectedObjectStatusChangedPayload {
  id: string
  state: 'online' | 'stale' | 'offline_pending_cleanup'
  lastHeartbeatAt?: string | null
}

export interface ConnectedObjectToolCallPayload {
  objectRef: ConnectedObjectRef
  callId: string
  toolName: string
  args: unknown
}

export interface ConnectedObjectToolResultPayload {
  objectRef: ConnectedObjectRef
  callId: string
  ok: boolean
  result?: unknown
  errorMessage?: string
}

export function createEmbedEnvelope<TPayload = unknown>(
  type: EmbedMessageType,
  payload?: TPayload,
  requestId?: string,
): EmbedEnvelope<TPayload> {
  return {
    channel: EMBED_CHANNEL,
    version: EMBED_VERSION,
    type,
    requestId,
    timestamp: Date.now(),
    ...(payload !== undefined ? { payload } : {}),
  }
}

export function isEmbedEnvelope(value: unknown): value is EmbedEnvelope {
  if (!value || typeof value !== 'object') {
    return false
  }

  const candidate = value as Partial<EmbedEnvelope>
  if (candidate.channel !== EMBED_CHANNEL || candidate.version !== EMBED_VERSION) {
    return false
  }

  if (typeof candidate.type !== 'string') {
    return false
  }

  if (candidate.requestId !== undefined && typeof candidate.requestId !== 'string') {
    return false
  }

  return typeof candidate.timestamp === 'number'
}
