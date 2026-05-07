export const EMBED_CHANNEL = 'higo-embed' as const
export const EMBED_VERSION = '1.0' as const

export type EmbedCommandType =
  | 'HIGO_EMBED_INIT'
  | 'HIGO_SESSION_UPSERT'
  | 'HIGO_SEND_MESSAGE'
  | 'HIGO_REGISTER_TOOL'
  | 'HIGO_UNREGISTER_TOOL'
  | 'HIGO_TOOL_RESULT'
  | 'HIGO_SET_READONLY'
  | 'HIGO_DESTROY'

export type EmbedEventType =
  | 'HIGO_EMBED_READY'
  | 'HIGO_AUTH_REQUIRED'
  | 'HIGO_SESSION_BOUND'
  | 'HIGO_MESSAGE_EVENT'
  | 'HIGO_TOOL_CALL'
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
  externalSessionKey: string
  embedSource: string
  title?: string
  metadata?: Record<string, unknown>
}

export interface EmbedUiConfig {
  theme?: 'light' | 'dark' | 'auto'
  locale?: 'zh-CN' | 'en-US'
}

export interface EmbedInitPayload {
  session: EmbedSessionConfig
  ui?: EmbedUiConfig
}

export interface SessionBoundPayload {
  sessionId: string
  mode: 'existing' | 'created'
  sessionType: 'embedded'
  readonlyInMain: boolean
}

export interface SendMessagePayload {
  sessionId: string
  text: string
}

export interface SessionToolSpec {
  name: string
  description: string
  inputSchema?: Record<string, unknown>
}

export interface RegisterToolPayload {
  sessionId: string
  tool: SessionToolSpec
}

export interface UnregisterToolPayload {
  sessionId: string
  toolName: string
}

export interface SetReadonlyPayload {
  sessionId: string
  readonly: boolean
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

export interface ToolCallPayload {
  sessionId: string
  callId: string
  toolName: string
  args: unknown
}

export interface ToolResultPayload {
  sessionId: string
  callId: string
  ok: boolean
  result?: unknown
  error?: {
    message: string
  }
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
